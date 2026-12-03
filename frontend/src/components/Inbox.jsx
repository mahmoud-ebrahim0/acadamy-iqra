import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fetchWithAuth, readJson } from '../utils/api';
import { useLang } from '../i18n/lang';

const POLL_MS = 10 * 1000;
const MAX_FILE_MB = 4; // Matches the server limit, which sits under Vercel's ~4.5 MB request cap.

const formatTime = (date, lang) => new Date(date).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
const formatSize = (size) => (size >= 1024 * 1024 ? `${(size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`);

/**
 * Attachment inside a message. The bytes are private, so they are fetched with the login token
 * and shown through a temporary local URL: images inline, voice notes in a player, the rest as
 * a download link.
 */
const AttachmentView = ({ messageId, attachment, t }) => {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl;
    let cancelled = false;
    fetchWithAuth(`/api/messages/file/${messageId}`)
      .then(async (res) => {
        if (!res.ok) throw new Error();
        objectUrl = URL.createObjectURL(await res.blob());
        if (!cancelled) setUrl(objectUrl);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [messageId]);

  if (failed) return <small>{t('inbox.fileError')}</small>;
  if (!url) return <small>{t('inbox.loading')}</small>;
  const type = attachment.contentType || '';
  if (type.startsWith('image/')) {
    return <a href={url} target="_blank" rel="noopener noreferrer"><img className="inbox-attach-img" src={url} alt={attachment.name} /></a>;
  }
  if (type.startsWith('audio/')) {
    return <audio className="inbox-attach-audio" controls preload="metadata" src={url} />;
  }
  return <a className="inbox-attach-file" href={url} download={attachment.name}>📎 {attachment.name} <small>({formatSize(attachment.size || 0)})</small></a>;
};

/**
 * Inbox: chat between a student and their teachers (or a teacher and their students).
 * Same component for both portals; the server decides who may talk to whom.
 */
const Inbox = () => {
  const { t, lang } = useLang();
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState(params.get('with') || '');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState(null);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);
  const fileInputRef = useRef(null);
  const recorderRef = useRef(null);

  const loadList = useCallback(async () => {
    try {
      const res = await fetchWithAuth('/api/messages/conversations');
      const body = await readJson(res);
      if (!res.ok) { setError(body.message || t('inbox.loadError')); return; }
      setError('');
      setItems(body.items || []);
    } catch {
      setError(t('inbox.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadThread = useCallback(async (id) => {
    if (!id) return;
    try {
      const res = await fetchWithAuth(`/api/messages/thread/${id}`);
      const body = await readJson(res);
      if (res.ok) setMessages(body.messages || []);
    } catch { /* keep the last messages */ }
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data from the API
  useEffect(() => { loadList(); }, [loadList]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads data from the API
    loadThread(activeId);
    const timer = setInterval(() => {
      if (document.hidden) return;
      loadList();
      loadThread(activeId);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [activeId, loadList, loadThread]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [messages.length, activeId]);

  const open = (id) => {
    setActiveId(id);
    setMessages([]);
    setParams(id ? { ...Object.fromEntries(params), with: id } : {}, { replace: true });
    setTimeout(loadList, 400);
  };

  const send = async (e) => {
    e.preventDefault();
    const text = draft.trim();
    if ((!text && !file) || sending) return;
    if (file && file.size > MAX_FILE_MB * 1024 * 1024) { setError(t('inbox.tooBig', { max: MAX_FILE_MB })); return; }
    setSending(true);
    try {
      let res;
      if (file) {
        const fd = new FormData();
        if (text) fd.append('body', text);
        fd.append('file', file, file.name);
        res = await fetchWithAuth(`/api/messages/thread/${activeId}`, { method: 'POST', body: fd });
      } else {
        res = await fetchWithAuth(`/api/messages/thread/${activeId}`, { method: 'POST', body: JSON.stringify({ body: text }) });
      }
      const body = await readJson(res);
      if (res.ok) {
        setMessages(m => [...m, body.message]);
        setDraft('');
        setFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        loadList();
      } else if (res.status === 413) {
        // Vercel rejects oversized requests before they reach the server; show the size message instead of a generic error.
        setError(t('inbox.tooBig', { max: MAX_FILE_MB }));
      } else {
        setError(t.server(body.message) || t('inbox.sendError'));
      }
    } catch {
      setError(t('inbox.sendError'));
    } finally {
      setSending(false);
    }
  };

  // Voice note: starts the microphone, and the recording is attached on stop.
  const toggleRecording = async () => {
    if (recording) {
      recorderRef.current?.stop();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        setRecording(false);
        if (chunks.length) {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const ext = (blob.type.split('/')[1] || 'webm').split(';')[0];
          setFile(new File([blob], `voice note.${ext}`, { type: blob.type }));
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setError('');
    } catch {
      setError(t('inbox.micError'));
    }
  };

  const active = items.find(c => c._id === activeId);
  const shown = items.filter(c => c.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="inbox" data-testid="inbox">
      <aside className={`inbox-list ${activeId ? 'inbox-hide-mobile' : ''}`}>
        <input className="inbox-search" type="search" placeholder={t('inbox.search')} value={search} onChange={e => setSearch(e.target.value)} />
        {loading && <p className="inbox-muted">{t('inbox.loading')}</p>}
        {!loading && !shown.length && <p className="inbox-muted">{t('inbox.noContacts')}</p>}
        {shown.map(c => (
          <button key={c._id} type="button" className={`inbox-contact ${c._id === activeId ? 'active' : ''}`} onClick={() => open(c._id)}>
            <span className="inbox-avatar" aria-hidden="true">{c.name.trim().charAt(0).toUpperCase()}</span>
            <span className="inbox-contact-text">
              <strong>{c.name}</strong>
              <small>{c.lastMessage ? `${c.lastMessage.mine ? t('inbox.you') + ' ' : ''}${c.lastMessage.body || (c.lastMessage.hasAttachment ? t('inbox.attachment') : '')}` : c.courses.join(', ')}</small>
            </span>
            {c.unread > 0 && <span className="inbox-badge">{c.unread}</span>}
          </button>
        ))}
      </aside>

      <section className={`inbox-thread ${activeId ? '' : 'inbox-hide-mobile'}`}>
        {!active ? (
          <div className="inbox-empty">
            <div style={{ fontSize: '2.4rem' }}>💬</div>
            <p>{t('inbox.pick')}</p>
          </div>
        ) : (
          <>
            <header className="inbox-thread-head">
              <button type="button" className="inbox-back" onClick={() => open('')} aria-label={t('inbox.back')}>←</button>
              <span className="inbox-avatar" aria-hidden="true">{active.name.trim().charAt(0).toUpperCase()}</span>
              <div><strong>{active.name}</strong><small>{active.courses.join(', ')}</small></div>
            </header>
            <div className="inbox-messages">
              {!messages.length && <p className="inbox-muted" style={{ textAlign: 'center' }}>{t('inbox.noMessages')}</p>}
              {messages.map(m => (
                <div key={m._id} className={`inbox-msg ${m.mine ? 'mine' : 'theirs'}`}>
                  {m.body && <p>{m.body}</p>}
                  {m.attachment?.name && <AttachmentView messageId={m._id} attachment={m.attachment} t={t} />}
                  <small>{formatTime(m.createdAt, lang)}{m.mine && m.readAt ? ' ✓✓' : ''}</small>
                </div>
              ))}
              <div ref={endRef} />
            </div>
            {error && <p className="acc-error" style={{ margin: '0 1rem' }}>{error}</p>}
            {file && (
              <div className="inbox-picked">
                <span>📎 {file.name} <small>({formatSize(file.size)})</small></span>
                <button type="button" onClick={() => { setFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }} aria-label={t('inbox.removeFile')}>✕</button>
              </div>
            )}
            <form className="inbox-compose" onSubmit={send}>
              <input
                ref={fileInputRef}
                type="file"
                hidden
                accept="image/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <button type="button" className="inbox-tool" onClick={() => fileInputRef.current?.click()} title={t('inbox.attach')} aria-label={t('inbox.attach')}>📎</button>
              <button type="button" className={`inbox-tool ${recording ? 'recording' : ''}`} onClick={toggleRecording} title={recording ? t('inbox.stopRecord') : t('inbox.record')} aria-label={recording ? t('inbox.stopRecord') : t('inbox.record')}>
                {recording ? '⏹' : '🎤'}
              </button>
              <input value={draft} onChange={e => setDraft(e.target.value)} maxLength={2000} placeholder={recording ? t('inbox.recording') : t('inbox.placeholder')} aria-label={t('inbox.placeholder')} />
              <button type="submit" disabled={sending || (!draft.trim() && !file)}>{t('inbox.send')}</button>
            </form>
          </>
        )}
      </section>
    </div>
  );
};

export default Inbox;
