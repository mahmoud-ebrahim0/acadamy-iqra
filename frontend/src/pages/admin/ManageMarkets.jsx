import { useEffect, useState } from 'react';
import { fetchWithAuth, readJson } from '../../utils/api';
import { useAdminLang } from '../../i18n/lang';
import { countryOptions, countryName } from '../../utils/countries';


const emptyMethod = () => ({ key: '', type: 'bank', enabled: false, showFeesNote: false, label: '', labelAr: '', account: '', holder: '', bankName: '', accountNumber: '', iban: '', swift: '', receivingCurrency: '', instructions: '', instructionsAr: '' });

/** Admin: conversion rate, currency, payment methods and bank details for each country (and "Other countries"). */
const ManageMarkets = () => {
  const { t, lang } = useAdminLang();
  const [markets, setMarkets] = useState(null);
  const [active, setActive] = useState('');
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState({ type: '', text: '' });
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState('');

  const load = async (select) => {
    try {
      const res = await fetchWithAuth('/api/admin/markets');
      const data = await readJson(res);
      if (!res.ok) throw new Error();
      setMarkets(data);
      const code = select || active || data[0]?.code;
      setActive(code);
      setDraft(structuredClone(data.find((m) => m.code === code) || data[0]));
    } catch {
      setMessage({ type: 'error', text: t('markets.loadError') });
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const marketLabel = (m) => (m.code === 'DEFAULT' ? t('markets.default') : `${countryName(m.code, lang)} (${m.code})`);
  const pick = (code) => { setActive(code); setDraft(structuredClone(markets.find((m) => m.code === code))); setMessage({ type: '', text: '' }); };
  const setField = (field, value) => setDraft((d) => ({ ...d, [field]: value }));
  const setMethod = (i, field, value) => setDraft((d) => ({ ...d, methods: d.methods.map((m, idx) => (idx === i ? { ...m, [field]: value } : m)) }));

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setMessage({ type: '', text: '' });
    try {
      const res = await fetchWithAuth(`/api/admin/markets/${draft.code}`, { method: 'PUT', body: JSON.stringify({ ...draft, rate: String(draft.rate) }) });
      const data = await readJson(res);
      if (!res.ok) { setMessage({ type: 'error', text: t.server(data.message) || t('markets.saveError') }); return; }
      await load(draft.code);
      setMessage({ type: 'success', text: t('markets.saved') });
    } catch {
      setMessage({ type: 'error', text: t('common.networkError') });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(t('markets.deleteConfirm', { name: marketLabel(draft) }))) return;
    const res = await fetchWithAuth(`/api/admin/markets/${draft.code}`, { method: 'DELETE' });
    if (res.ok) load('DEFAULT');
  };

  const addCountry = () => {
    const code = newCode.toUpperCase();
    if (!code || markets.some((m) => m.code === code)) { if (code) pick(code); return; }
    const created = { code, name: countryName(code, 'en'), currency: 'USD', rate: 1, methods: [] };
    setMarkets((list) => [...list, created]);
    setActive(code);
    setDraft(created);
    setNewCode('');
  };

  if (!markets || !draft) return <div className="ov-page">{message.text ? <div className={`crs-flash ${message.type}`}>{message.text}</div> : <p className="ov-empty">{t('markets.loading')}</p>}</div>;

  return (
    <div className="ov-page">
      <header className="welcome-hero">
        <div>
          <h1>{t('markets.title')}</h1>
          <p className="page-sub">{t('markets.subtitle')}</p>
        </div>
      </header>

      <div className="mk-tabs">
        {markets.map((m) => (
          <button type="button" key={m.code} className={m.code === active ? 'active' : ''} onClick={() => pick(m.code)}>
            {marketLabel(m)}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '1.2rem', flexWrap: 'wrap' }}>
        <select className="form-control" style={{ maxWidth: '260px' }} value={newCode} onChange={(e) => setNewCode(e.target.value)} aria-label={t('markets.addCountry')}>
          <option value="">{t('markets.addCountry')}</option>
          {countryOptions(lang).map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}
        </select>
        <button type="button" className="sched-btn sched-btn-ghost" onClick={addCountry} disabled={!newCode}>+</button>
      </div>

      {message.text && <div className={`crs-flash ${message.type}`}>{message.text}</div>}

      <form onSubmit={save} className="set-form">
        <section className="set-card">
          <header>
            <span aria-hidden="true">💰</span>
            <div><h3>{marketLabel(draft)}</h3><p>{t('markets.currencyNote')}</p></div>
          </header>
          <div className="mk-grid">
            <div className="acc-field">
              <label htmlFor="mk-currency">{t('markets.currency')}</label>
              <input id="mk-currency" dir="ltr" className="form-control" maxLength={3} value={draft.currency} onChange={(e) => setField('currency', e.target.value.toUpperCase())} required />
            </div>
            <div className="acc-field">
              <label htmlFor="mk-rate">{t('markets.rate')}</label>
              <input id="mk-rate" dir="ltr" type="number" min="0" step="0.0001" className="form-control" value={draft.rate ?? 1} onChange={(e) => setField('rate', e.target.value)} required />
              <small className="acc-hint">{t('markets.rateHelp')}</small>
            </div>
          </div>
        </section>

        <section className="set-card">
          <header>
            <span aria-hidden="true">🏦</span>
            <div><h3>{t('markets.methods')}</h3></div>
          </header>
          {draft.methods.map((m, i) => (
            <div key={i} className="mk-method">
              <header>
                <strong>{m.key || '—'}</strong>
                <label className="mk-toggle">
                  <input type="checkbox" checked={m.enabled} onChange={(e) => setMethod(i, 'enabled', e.target.checked)} /> {t('markets.enabled')}
                </label>
                <button type="button" className="sched-btn sched-btn-ghost" onClick={() => setDraft((d) => ({ ...d, methods: d.methods.filter((_, idx) => idx !== i) }))}>{t('markets.removeMethod')}</button>
              </header>
              <div className="mk-grid">
                <div className="acc-field">
                  <label>{t('markets.f.key')}</label>
                  <input className="form-control" value={m.key} maxLength={40} onChange={(e) => setMethod(i, 'key', e.target.value)} required />
                </div>
                <div className="acc-field">
                  <label>{t('markets.f.type')}</label>
                  <select className="form-control" value={m.type} onChange={(e) => setMethod(i, 'type', e.target.value)}>
                    <option value="wallet">{t('markets.type.wallet')}</option>
                    <option value="bank">{t('markets.type.bank')}</option>
                  </select>
                </div>
                {['label', 'labelAr'].map((f) => (
                  <div className="acc-field" key={f}>
                    <label>{t(`markets.f.${f}`)}</label>
                    <input className="form-control" value={m[f] || ''} maxLength={60} onChange={(e) => setMethod(i, f, e.target.value)} />
                  </div>
                ))}
                {m.type === 'wallet' ? (
                  <div className="acc-field">
                    <label>{t('markets.f.account')}</label>
                    <input dir="ltr" className="form-control" value={m.account || ''} onChange={(e) => setMethod(i, 'account', e.target.value)} />
                    <small className="acc-hint">{t('markets.walletFallback')}</small>
                  </div>
                ) : (
                  ['holder', 'bankName', 'accountNumber', 'iban', 'swift', 'receivingCurrency'].map((f) => (
                    <div className="acc-field" key={f}>
                      <label>{t(`markets.f.${f}`)}</label>
                      <input dir="ltr" className="form-control" value={m[f] || ''} maxLength={f === 'holder' || f === 'bankName' ? 120 : 60} onChange={(e) => setMethod(i, f, e.target.value)} />
                    </div>
                  ))
                )}
              </div>
              {['instructions', 'instructionsAr'].map((f) => (
                <div className="acc-field" key={f} style={{ marginTop: '0.8rem' }}>
                  <label>{t(`markets.f.${f}`)}</label>
                  <textarea className="form-control" rows={2} maxLength={1000} value={m[f] || ''} onChange={(e) => setMethod(i, f, e.target.value)} />
                </div>
              ))}
              <label className="mk-toggle" style={{ marginTop: '0.8rem' }}>
                <input type="checkbox" checked={m.showFeesNote} onChange={(e) => setMethod(i, 'showFeesNote', e.target.checked)} /> {t('markets.feesNote')}
              </label>
              {!m.enabled && <p className="acc-hint">{t('markets.warnNoData')}</p>}
            </div>
          ))}
          <button type="button" className="sched-btn sched-btn-ghost" style={{ marginTop: '1rem' }} onClick={() => setDraft((d) => ({ ...d, methods: [...d.methods, emptyMethod()] }))}>{t('markets.addMethod')}</button>
        </section>

        <div style={{ display: 'flex', gap: '0.7rem', flexWrap: 'wrap' }}>
          <button type="submit" className="sched-btn sched-btn-primary" disabled={saving}>{saving ? t('common.saving') : t('markets.save')}</button>
          {draft.code !== 'DEFAULT' && <button type="button" className="sched-btn sched-btn-ghost" onClick={remove}>🗑 {t('markets.delete')}</button>}
        </div>
      </form>
    </div>
  );
};

export default ManageMarkets;
