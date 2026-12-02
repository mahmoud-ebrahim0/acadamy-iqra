import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fetchWithAuth, readJson } from '../utils/api';
import { useLang } from '../i18n/lang';

const POLL_MS = 10 * 1000;

const formatTime = (date, lang) => new Date(date).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });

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
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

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
    if (!text || sending) return;
    setSending(true);
    try {
      const res = await fetchWithAuth(`/api/messages/thread/${activeId}`, { method: 'POST', body: JSON.stringify({ body: text }) });
      const body = await readJson(res);
      if (res.ok) {
        setMessages(m => [...m, body.message]);
        setDraft('');
        loadList();
      } else {
        setError(t.server(body.message) || t('inbox.sendError'));
      }
    } catch {
      setError(t('inbox.sendError'));
    } finally {
      setSending(false);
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
              <small>{c.lastMessage ? `${c.lastMessage.mine ? t('inbox.you') + ' ' : ''}${c.lastMessage.body}` : c.courses.join(', ')}</small>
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
                  <p>{m.body}</p>
                  <small>{formatTime(m.createdAt, lang)}{m.mine && m.readAt ? ' ✓✓' : ''}</small>
                </div>
              ))}
              <div ref={endRef} />
            </div>
            {error && <p className="acc-error" style={{ margin: '0 1rem' }}>{error}</p>}
            <form className="inbox-compose" onSubmit={send}>
              <input value={draft} onChange={e => setDraft(e.target.value)} maxLength={2000} placeholder={t('inbox.placeholder')} aria-label={t('inbox.placeholder')} />
              <button type="submit" disabled={sending || !draft.trim()}>{t('inbox.send')}</button>
            </form>
          </>
        )}
      </section>
    </div>
  );
};

export default Inbox;
