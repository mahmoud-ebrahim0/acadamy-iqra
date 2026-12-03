import { useState } from 'react';
import { fetchWithAuth } from '../utils/api';

/**
 * Link to a payment receipt. Private receipts (a "/api/receipts/..." path) need the login token,
 * so they are fetched with it and opened as a temporary local file. Older public links open as before.
 */
export default function ReceiptLink({ url, label, className }) {
  const [busy, setBusy] = useState(false);
  if (!url) return null;
  if (/^https?:\/\//.test(url)) {
    return <a href={url} target="_blank" rel="noopener noreferrer" className={className}>🧾 {label}</a>;
  }
  const open = async () => {
    if (busy) return;
    setBusy(true);
    const tab = window.open('', '_blank');
    try {
      const res = await fetchWithAuth(url);
      if (!res.ok) throw new Error('failed');
      const objectUrl = URL.createObjectURL(await res.blob());
      if (tab) tab.location.href = objectUrl; else window.open(objectUrl, '_blank');
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    } catch {
      tab?.close();
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" onClick={open} disabled={busy} className={className || 'ov-link-btn'}>🧾 {label}</button>;
}
