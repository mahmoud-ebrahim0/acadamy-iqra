import { useEffect, useState } from 'react';
import { API_URL, fetchWithAuth, readJson } from '../utils/api';
import { useLang } from '../i18n/lang';
import { formatMoney } from '../utils/money';
import PaymentDetails from './PaymentDetails';
import ReceiptLink from './ReceiptLink';

/** Payment state of one order for the student, with transfer details and receipt upload while unpaid. */
const StudentPaymentPanel = ({ enrollment, onChanged }) => {
  const { t, lang } = useLang();
  const status = enrollment.paymentStatus;
  const canUpload = ['Pending', 'Rejected', 'Awaiting Verification'].includes(status);
  const [method, setMethod] = useState(null);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ type: '', text: '' });

  useEffect(() => {
    if (!canUpload || status === 'Awaiting Verification') return undefined;
    let cancelled = false;
    fetch(`${API_URL}/api/client/checkout-options?country=${encodeURIComponent(enrollment.country || '')}`)
      .then(readJson)
      .then((data) => !cancelled && setMethod(data.market?.methods?.find((m) => m.key === enrollment.paymentMethod) || null))
      .catch(() => {});
    return () => { cancelled = true; };
  }, [canUpload, status, enrollment.country, enrollment.paymentMethod]);

  const upload = async () => {
    if (!file) { setMsg({ type: 'error', text: t('pay.chooseFile') }); return; }
    // Vercel rejects requests over ~4.5 MB before they reach the server; keep receipts under the app's 4 MB limit.
    if (file.size > 4 * 1024 * 1024) { setMsg({ type: 'error', text: t('file.tooBig') }); return; }
    setBusy(true);
    setMsg({ type: '', text: '' });
    try {
      const body = new FormData();
      body.append('screenshot', file);
      const res = await fetchWithAuth(`/api/student/enrollments/${enrollment._id}/receipt`, { method: 'POST', body });
      const data = await readJson(res);
      if (!res.ok) { setMsg({ type: 'error', text: res.status === 413 ? t('file.tooBig') : (t.server(data.message) || t('pay.error')) }); return; }
      setFile(null);
      setMsg({ type: 'success', text: t('pay.uploaded') });
      onChanged?.();
    } catch {
      setMsg({ type: 'error', text: t('pay.error') });
    } finally {
      setBusy(false);
    }
  };

  const cls = status === 'Awaiting Verification' ? 'Awaiting' : status;
  return (
    <div className="pay-panel">
      <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>💳 {t('pay.title')}</strong>
        <span className={`pay-status ${cls}`}>{t(`pay.status.${status}`)}</span>
        {enrollment.amount != null && enrollment.currency && (
          <span className="pay-country-note" style={{ margin: 0 }}>{t('pay.amount')}: <bdi>{formatMoney(enrollment.amount, enrollment.currency, lang)}</bdi></span>
        )}
      </div>
      {status === 'Rejected' && enrollment.paymentNote && <p className="pay-fees">{t('pay.note')}: {enrollment.paymentNote}</p>}
      {method && (status === 'Pending' || status === 'Rejected') && <PaymentDetails method={method} />}
      {enrollment.hasReceipt && <p className="pay-fees"><ReceiptLink url={`/api/receipts/${enrollment._id}`} label={t('pay.viewReceipt')} /></p>}
      {canUpload && (
        <div>
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files[0] || null)} />
          <button type="button" className="sched-btn sched-btn-primary" style={{ marginInlineStart: '0.6rem' }} disabled={busy} onClick={upload}>
            {busy ? t('pay.uploading') : status === 'Pending' ? t('pay.upload') : t('pay.reupload')}
          </button>
        </div>
      )}
      {msg.text && <p className={msg.type === 'error' ? 'pay-fees' : 'pay-country-note'} style={msg.type === 'error' ? { color: '#b91c1c' } : { color: '#047857' }}>{msg.text}</p>}
    </div>
  );
};

export default StudentPaymentPanel;
