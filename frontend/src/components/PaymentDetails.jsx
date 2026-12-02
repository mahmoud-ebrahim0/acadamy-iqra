import { useState } from 'react';
import { useLang } from '../i18n/lang';

const CopyButton = ({ value }) => {
  const { t } = useLang();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.createElement('textarea');
      el.value = value;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setDone(true);
    setTimeout(() => setDone(false), 1800);
  };
  return (
    <button type="button" onClick={copy} className="pay-copy" aria-label={t('checkout.copy')}>
      {done ? `✓ ${t('checkout.copied')}` : `📋 ${t('checkout.copy')}`}
    </button>
  );
};

const Row = ({ label, value, copy }) => (value ? (
  <div className="pay-row">
    <span className="pay-row-label">{label}</span>
    <bdi dir="ltr" className="pay-row-value">{value}</bdi>
    {copy && <CopyButton value={value} />}
  </div>
) : null);

/** Where to send the money for one payment method (wallet number or bank account), with Copy buttons. */
const PaymentDetails = ({ method }) => {
  const { t, lang } = useLang();
  if (!method) return null;
  const instructions = (lang === 'ar' && method.instructionsAr) || method.instructions;
  return (
    <div className="pay-details">
      {method.type === 'wallet' ? (
        <Row label={t('checkout.field.account')} value={method.account} copy />
      ) : (
        <>
          <Row label={t('checkout.field.holder')} value={method.holder} />
          <Row label={t('checkout.field.bankName')} value={method.bankName} />
          <Row label={t('checkout.field.accountNumber')} value={method.accountNumber} copy />
          <Row label="IBAN" value={method.iban} copy />
          <Row label="SWIFT / BIC" value={method.swift} copy />
          <Row label={t('checkout.field.receivingCurrency')} value={method.receivingCurrency} />
        </>
      )}
      {instructions && <p className="pay-instructions">{instructions}</p>}
      {method.showFeesNote && <p className="pay-fees">ℹ️ {t('checkout.feesNote')}</p>}
    </div>
  );
};

export default PaymentDetails;
