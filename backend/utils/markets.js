import Market from '../models/Market.js';
import Setting from '../models/Setting.js';

// Starting values used when the admin has not saved anything yet. Prices are editable placeholders.
// Payment methods start DISABLED and without account data: nothing is shown to students until the
// admin enters the real details and turns the method on.
const method = (key, type, extra = {}) => ({ key, type, enabled: false, ...extra });

export const DEFAULT_MARKETS = [
    {
        code: 'EG', name: 'Egypt', currency: 'EGP', rate: 50,
        methods: [method('InstaPay', 'wallet'), method('Vodafone Cash', 'wallet'), method('Bank Transfer', 'bank', { receivingCurrency: 'EGP' })],
    },
    {
        code: 'SA', name: 'Saudi Arabia', currency: 'SAR', rate: 3.75,
        methods: [method('Bank Transfer', 'bank', { label: 'International bank transfer', labelAr: 'تحويل بنكي دولي', receivingCurrency: 'SAR', showFeesNote: true })],
    },
    {
        code: 'DEFAULT', name: 'Other countries', currency: 'USD', rate: 1,
        methods: [method('Bank Transfer', 'bank', { label: 'International bank transfer', labelAr: 'تحويل بنكي دولي', receivingCurrency: 'USD', showFeesNote: true })],
    },
];

/** Creates the default markets only when the collection is empty. Never touches existing markets. */
export const ensureMarkets = async () => {
    if ((await Market.estimatedDocumentCount()) === 0) {
        await Market.insertMany(DEFAULT_MARKETS, { ordered: false }).catch(() => {});
    }
};

/** Country code of the visitor from the hosting proxy headers (no external service, no cost). */
export const detectCountry = (req) => {
    const raw = req.headers['x-vercel-ip-country'] || req.headers['cf-ipcountry'] || req.headers['x-country-code'] || '';
    const code = String(raw).trim().toUpperCase();
    return /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : null;
};

export const normalizeCountry = (value) => {
    const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
    return /^[A-Z]{2}$/.test(code) ? code : null;
};

/** Market for a country: its own market if it exists, otherwise DEFAULT. */
export const findMarket = async (country) => {
    await ensureMarkets();
    const own = country ? await Market.findOne({ code: country }).lean() : null;
    return own || (await Market.findOne({ code: 'DEFAULT' }).lean());
};

/**
 * The price of a course in a market: its USD price times the market's rate, rounded so it
 * looks like a price, not a calculation (whole units; steps of 5 once it reaches 500).
 * Used for every displayed price and for the charged amount, so the two always match.
 */
export const coursePrice = (market, usdPrice) => {
    const rate = Number(market?.rate);
    const raw = Number(usdPrice) * (Number.isFinite(rate) && rate > 0 ? rate : 1);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return raw >= 500 ? Math.round(raw / 5) * 5 : Math.round(raw);
};

const hasText = (v) => typeof v === 'string' && v.trim().length > 0;

/** A method is shown only when it is enabled AND has real data to pay to. */
export const methodIsUsable = (m, settings = {}) => {
    if (!m || !m.enabled) return false;
    if (m.type === 'wallet') return hasText(walletAccount(m, settings));
    return hasText(m.holder) && (hasText(m.iban) || hasText(m.accountNumber));
};

// Egypt wallet numbers saved earlier on the Settings page are still used when the market has none.
const walletAccount = (m, settings) => {
    if (hasText(m.account)) return m.account;
    if (m.key === 'Vodafone Cash') return settings.vodafoneCash || '';
    if (m.key === 'InstaPay') return settings.instapay || '';
    return '';
};

/** What a student may see: only usable methods. */
export const publicMarket = async (market) => {
    const settings = await Setting.getSite();
    const methods = (market.methods || [])
        .filter((m) => methodIsUsable(m, settings))
        .map((m) => ({
            key: m.key,
            label: m.label || m.key,
            labelAr: m.labelAr || '',
            type: m.type,
            account: m.type === 'wallet' ? walletAccount(m, settings) : '',
            holder: m.holder, bankName: m.bankName, accountNumber: m.accountNumber, iban: m.iban, swift: m.swift,
            receivingCurrency: m.receivingCurrency,
            instructions: m.instructions, instructionsAr: m.instructionsAr,
            showFeesNote: Boolean(m.showFeesNote),
        }));
    return { code: market.code, name: market.name, currency: market.currency, rate: market.rate ?? 1, price: market.price, methods };
};
