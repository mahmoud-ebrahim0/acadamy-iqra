// Run with: npm test  (uses a temporary in-memory MongoDB; touches no real data)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PORT = 5600 + Math.floor(Math.random() * 300);
let mongod, base, Market, Enrollment, Course, User;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri('tests');
    process.env.PORT = String(PORT);
    process.env.JWT_SECRET = 'x'.repeat(40);
    await import('../server.js');
    base = `http://127.0.0.1:${PORT}`;
    ({ default: Market } = await import('../models/Market.js'));
    ({ default: Enrollment } = await import('../models/Enrollment.js'));
    ({ default: Course } = await import('../models/Course.js'));
    ({ default: User } = await import('../models/User.js'));
    for (let i = 0; i < 50 && (await import('mongoose')).default.connection.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 100));
});
after(async () => { await mongod.stop(); process.exit(0); });

const get = (path, headers = {}) => fetch(base + path, { headers }).then(async (r) => ({ status: r.status, body: await r.json() }));
const json = (path, method, token, data) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(data) }).then(async (r) => ({ status: r.status, body: await r.json() }));

let adminToken, course;
const bank = { key: 'Bank Transfer', type: 'bank', enabled: true, holder: 'PLACEHOLDER Holder', bankName: 'PLACEHOLDER Bank', iban: 'PLACEHOLDER-IBAN', swift: 'PLACEHOLDER', receivingCurrency: 'USD', showFeesNote: true };

async function login(email, password) {
    const r = await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    return (await r.json()).token;
}

async function checkout({ country, method = 'Bank Transfer', receipt = false, email, extra = {} }) {
    const fd = new FormData();
    const f = { courseId: String(course._id), paymentMethod: method, name: 'Test Student', age: '20', whatsapp: '+201000000000', email, password: 'password123', level: 'Beginner', ...extra };
    if (country) f.country = country;
    for (const [k, v] of Object.entries(f)) fd.append(k, v);
    if (receipt) fd.append('screenshot', new Blob([png], { type: 'image/png' }), 'r.png');
    const r = await fetch(base + '/api/client/checkout', { method: 'POST', body: fd });
    return { status: r.status, body: await r.json() };
}

test('setup: admin, course, placeholder markets', async () => {
    await User.create({ name: 'Admin', email: 'admin@t.test', password: 'password123', role: 'admin' });
    adminToken = await login('admin@t.test', 'password123');
    assert.ok(adminToken);
    course = await Course.create({ title: 'Course', description: 'd', price: '99', level: 'Beginner' });
    const markets = await get('/api/admin/markets').catch(() => null);
    assert.equal(markets?.status, 401); // admin only
    const list = await fetch(base + '/api/admin/markets', { headers: { Authorization: `Bearer ${adminToken}` } }).then((r) => r.json());
    assert.deepEqual(list.map((m) => m.code).sort(), ['DEFAULT', 'EG', 'SA']);
    const prices = Object.fromEntries(list.map((m) => [m.code, `${m.price} ${m.currency}`]));
    assert.deepEqual(prices, { EG: '1500 EGP', SA: '170 SAR', DEFAULT: '45 USD' });
});

test('methods without real data are never offered', async () => {
    const r = await get('/api/client/checkout-options?country=EG');
    assert.equal(r.body.market.methods.length, 0);
    // enabling a bank method without details is refused
    const bad = await json('/api/admin/markets/SA', 'PUT', adminToken, { name: 'Saudi Arabia', currency: 'SAR', price: 170, methods: [{ key: 'Bank Transfer', type: 'bank', enabled: true }] });
    assert.equal(bad.status, 400);
});

test('country detection, manual override and currency/price per market', async () => {
    for (const [code, name, cur, price, methods] of [
        ['EG', 'Egypt', 'EGP', 1500, [{ key: 'InstaPay', type: 'wallet', enabled: true, account: 'PLACEHOLDER@instapay' }, { key: 'Vodafone Cash', type: 'wallet', enabled: true, account: '01000000000' }, { ...bank, receivingCurrency: 'EGP', showFeesNote: false }]],
        ['SA', 'Saudi Arabia', 'SAR', 170, [bank]],
        ['DEFAULT', 'Other countries', 'USD', 45, [bank]],
    ]) {
        const r = await json(`/api/admin/markets/${code}`, 'PUT', adminToken, { name, currency: cur, price, methods });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    const eg = await get('/api/client/checkout-options', { 'x-vercel-ip-country': 'EG' });
    assert.equal(eg.body.detectedCountry, 'EG');
    assert.equal(eg.body.market.currency, 'EGP');
    assert.deepEqual(eg.body.market.methods.map((m) => m.key), ['InstaPay', 'Vodafone Cash', 'Bank Transfer']);
    const sa = await get('/api/client/checkout-options', { 'x-vercel-ip-country': 'SA' });
    assert.equal(sa.body.market.currency, 'SAR');
    assert.deepEqual(sa.body.market.methods.map((m) => m.key), ['Bank Transfer']);
    const de = await get('/api/client/checkout-options', { 'x-vercel-ip-country': 'DE' });
    assert.equal(de.body.country, 'DE');
    assert.equal(de.body.market.currency, 'USD');
    assert.equal(de.body.market.price, 45);
    // manual choice beats detection; unknown detection falls back to Egypt
    const manual = await get('/api/client/checkout-options?country=SA', { 'x-vercel-ip-country': 'DE' });
    assert.equal(manual.body.market.currency, 'SAR');
    const none = await get('/api/client/checkout-options');
    assert.equal(none.body.detectedCountry, null);
    assert.equal(none.body.country, 'EG');
});

test('backend sets the price: a tampered browser price is ignored and saved on the order', async () => {
    const r = await checkout({ country: 'SA', email: 's1@t.test', receipt: true, extra: { price: '1', amount: '1', currency: 'USD' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const e = await Enrollment.findOne().sort({ enrolledAt: -1 }).lean();
    assert.equal(e.amount, 170);
    assert.equal(e.currency, 'SAR');
    assert.equal(e.country, 'SA');
});

test('old orders keep their price when admin changes prices', async () => {
    await json('/api/admin/markets/SA', 'PUT', adminToken, { name: 'Saudi Arabia', currency: 'SAR', price: 199, methods: [bank] });
    const old = await Enrollment.findOne({ country: 'SA' }).lean();
    assert.equal(old.amount, 170);
    const r = await checkout({ country: 'SA', email: 's2@t.test', receipt: true });
    assert.equal(r.status, 201);
    const fresh = await Enrollment.findOne({ student: (await User.findOne({ email: 's2@t.test' }))._id }).lean();
    assert.equal(fresh.amount, 199);
});

test('methods not enabled for the country are refused', async () => {
    const r = await checkout({ country: 'SA', method: 'InstaPay', email: 's3@t.test', receipt: true });
    assert.equal(r.status, 400);
    const card = await checkout({ country: 'EG', method: 'Credit Card', email: 's4@t.test', receipt: true });
    assert.equal(card.status, 400);
    assert.equal((await User.find().lean()).filter((u) => ['s3@t.test', 's4@t.test'].includes(u.email)).length, 0);
});

test('payment cycle: Pending -> Awaiting Verification -> Paid only by admin; course not active before', async () => {
    const r = await checkout({ country: 'EG', method: 'InstaPay', email: 'cycle@t.test' }); // no receipt yet
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const user = await User.findOne({ email: 'cycle@t.test' });
    let e = await Enrollment.findOne({ student: user._id });
    assert.equal(e.paymentStatus, 'Pending');
    assert.equal(e.status, 'Pending');
    // student uploads the receipt later
    const fd = new FormData();
    fd.append('screenshot', new Blob([png], { type: 'image/png' }), 'r.png');
    const up = await fetch(`${base}/api/student/enrollments/${e._id}/receipt`, { method: 'POST', headers: { Authorization: `Bearer ${r.body.token}` }, body: fd });
    assert.equal(up.status, 200);
    e = await Enrollment.findById(e._id);
    assert.equal(e.paymentStatus, 'Awaiting Verification');
    assert.equal(e.status, 'Pending'); // receipt alone does not activate
    // a student cannot approve their own payment
    const self = await json(`/api/admin/enrollments/${e._id}`, 'PUT', r.body.token, { paymentStatus: 'Paid' });
    assert.ok([401, 403].includes(self.status));
    // admin rejects, then accepts
    const rej = await json(`/api/admin/enrollments/${e._id}`, 'PUT', adminToken, { paymentStatus: 'Rejected', paymentNote: 'Amount not received' });
    assert.equal(rej.status, 200);
    e = await Enrollment.findById(e._id);
    assert.equal(e.paymentStatus, 'Rejected');
    assert.equal(e.status, 'Pending');
    const ok = await json(`/api/admin/enrollments/${e._id}`, 'PUT', adminToken, { paymentStatus: 'Paid' });
    assert.equal(ok.status, 200);
    e = await Enrollment.findById(e._id);
    assert.equal(e.paymentStatus, 'Paid');
    assert.equal(e.status, 'Active');
    const bad = await json(`/api/admin/enrollments/${e._id}`, 'PUT', adminToken, { paymentStatus: 'Nonsense' });
    assert.equal(bad.status, 400);
});

test('receipt upload rejects non-images', async () => {
    const fd = new FormData();
    const f = { courseId: String(course._id), paymentMethod: 'Bank Transfer', country: 'DE', name: 'X', age: '20', whatsapp: '+49123456', email: 'pdf@t.test', password: 'password123', level: 'Beginner' };
    for (const [k, v] of Object.entries(f)) fd.append(k, v);
    fd.append('screenshot', new Blob(['%PDF-1.4'], { type: 'application/pdf' }), 'r.pdf');
    const r = await fetch(base + '/api/client/checkout', { method: 'POST', body: fd });
    assert.equal(r.status, 400);
});

test('student API never exposes bank accounts of other markets or admin data', async () => {
    const r = await get('/api/client/checkout-options?country=DE');
    const text = JSON.stringify(r.body);
    assert.ok(!text.includes('1500'));
    assert.ok(!('_id' in r.body.market));
});
