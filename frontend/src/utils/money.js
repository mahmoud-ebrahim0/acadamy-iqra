/** "EGP 1,500", "SAR 170", "USD 45" – the currency code is always shown, never converted. */
export const formatMoney = (amount, currency, lang = 'en') => {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '';
  const num = n.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
  return currency ? `${num} ${currency}` : num;
};
