import mongoose from 'mongoose';

// One document per selling market (a country, or DEFAULT for every other country).
// The admin edits the conversion rate, currency, enabled payment methods and bank details from
// the dashboard, so adding a country or a payment method later needs no code change or rebuild.
export const METHOD_TYPES = ['wallet', 'bank'];

const methodSchema = new mongoose.Schema({
    // Stored on the order as paymentMethod, e.g. "InstaPay", "Vodafone Cash", "Bank Transfer".
    key: { type: String, required: true, trim: true, maxlength: 40 },
    label: { type: String, trim: true, maxlength: 60, default: '' },
    labelAr: { type: String, trim: true, maxlength: 60, default: '' },
    type: { type: String, enum: METHOD_TYPES, default: 'bank' },
    enabled: { type: Boolean, default: false },
    // Wallet methods (InstaPay / Vodafone Cash): number or handle to send money to.
    account: { type: String, trim: true, maxlength: 120, default: '' },
    // Bank transfer details.
    holder: { type: String, trim: true, maxlength: 120, default: '' },
    bankName: { type: String, trim: true, maxlength: 120, default: '' },
    accountNumber: { type: String, trim: true, maxlength: 60, default: '' },
    iban: { type: String, trim: true, maxlength: 50, default: '' },
    swift: { type: String, trim: true, maxlength: 20, default: '' },
    receivingCurrency: { type: String, trim: true, maxlength: 10, default: '' },
    instructions: { type: String, trim: true, maxlength: 1000, default: '' },
    instructionsAr: { type: String, trim: true, maxlength: 1000, default: '' },
    // Shows "may take time and bank fees" notice (international transfers).
    showFeesNote: { type: Boolean, default: false },
}, { _id: false });

const marketSchema = new mongoose.Schema({
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, match: /^([A-Z]{2}|DEFAULT)$/ },
    name: { type: String, trim: true, maxlength: 80, default: '' },
    currency: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z]{3}$/ },
    // 1 USD = `rate` of this market's currency. The price shown and charged for a course is its
    // USD price times this rate, so the admin writes one number per country (e.g. 50 for Egypt).
    rate: { type: Number, min: 0, max: 1000000, default: 1 },
    // Legacy flat price per market, kept for old records; no longer used for charging.
    price: { type: Number, min: 0, max: 10000000, default: 0 },
    methods: { type: [methodSchema], default: [] },
    updatedAt: { type: Date, default: Date.now },
});

export default mongoose.model('Market', marketSchema);
