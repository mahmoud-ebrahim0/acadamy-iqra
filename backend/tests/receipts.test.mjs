// Private receipts. Run with: npm test  (temporary in-memory MongoDB, synthetic data only)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PORT = 6100 + Math.floor(Math.random() * 300);
let mongod, base, Enrollment, Receipt, Course, User, adminToken, course;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const auth = (t) => (t ? { Authorization: `Bearer ${t}` } : {});

before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri('rtests');
    process.env.PORT = String(PORT);
    process.env.JWT_SECRET = 'y'.repeat(40);
    await import('../server.js');
    base = `http://127.0.0.1:${PORT}`;
    ({ default: Enrollment } = await import('../models/Enrollment.js'));
    ({ default: Receipt } = await import('../models/Receipt.js'));
    ({ default: Course } = await import('../models/Course.js'));
    ({ default: User } = await import('../models/User.js'));
    const mongoose = (await import('mongoose')).default;
    for (let i = 0; i < 50 && mongoose.connection.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 100));
});
after(async () => { await mongod.stop(); process.exit(0); });

async function checkout(email, file) {
    const fd = new FormData();
    const f = { courseId: String(course._id), paymentMethod: 'Bank Transfer', country: 'SA', name: 'Student', age: '20', whatsapp: '+201000000000', email, password: 'password123', level: 'Beginner' };
    for (const [k, v] of Object.entries(f)) fd.append(k, v);
    if (file) fd.append('screenshot', new Blob([file.data], { type: file.type }), file.name);
    const r = await fetch(base + '/api/client/checkout', { method: 'POST', body: fd });
    return { status: r.status, body: await r.json() };
}
const read = (id, token) => fetch(`${base}/api/receipts/${id}`, { headers: auth(token) });

test('setup', async () => {
    await User.create({ name: 'Admin', email: 'admin@t.test', password: 'password123', role: 'admin' });
    adminToken = (await (await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@t.test', password: 'password123' }) })).json()).token;
    course = await Course.create({ title: 'Course', description: 'd', price: '99', level: 'Beginner' });
    const bank = { key: 'Bank Transfer', type: 'bank', enabled: true, holder: 'PLACEHOLDER', bankName: 'PLACEHOLDER', iban: 'PLACEHOLDER', swift: 'PLACEHOLDER', receivingCurrency: 'SAR' };
    const m = await fetch(base + '/api/admin/markets/SA', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...auth(adminToken) }, body: JSON.stringify({ name: 'Saudi Arabia', currency: 'SAR', price: 170, methods: [bank] }) });
    assert.equal(m.status, 200);
});

let A, B, enrA;
test('checkout with a receipt stores it privately, not at a public URL', async () => {
    A = await checkout('a@t.test', { data: png, type: 'image/png', name: 'r.png' });
    assert.equal(A.status, 201, JSON.stringify(A.body));
    B = await checkout('b@t.test', { data: png, type: 'image/png', name: 'r.png' });
    enrA = await Enrollment.findOne({ student: (await User.findOne({ email: 'a@t.test' }))._id });
    assert.equal(enrA.paymentStatus, 'Awaiting Verification');
    assert.equal(enrA.receiptUrl, `/api/receipts/${enrA._id}`);
    assert.ok(!/^https?:/.test(enrA.receiptUrl));
    assert.equal(await Receipt.countDocuments(), 2);
});

test('the order student can read their receipt', async () => {
    const r = await read(enrA._id, A.body.token);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), png);
});

test('an admin can read it', async () => {
    const r = await read(enrA._id, adminToken);
    assert.equal(r.status, 200);
});

test('signed-out users cannot read it', async () => {
    assert.equal((await read(enrA._id)).status, 401);
    assert.equal((await read(enrA._id, 'not-a-token')).status, 401);
});

test('another student cannot read it (same answer as a missing receipt)', async () => {
    const other = await read(enrA._id, B.body.token);
    assert.equal(other.status, 404);
    const missing = await read('64b0000000000000000000aa', B.body.token);
    assert.equal(missing.status, 404);
    assert.equal(await other.text().then((t) => JSON.parse(t).message), await missing.json().then((j) => j.message));
});

test('an instructor cannot read it', async () => {
    const jwt = (await import('jsonwebtoken')).default;
    const inst = await User.create({ name: 'Inst', email: 'i@t.test', password: 'password123', role: 'instructor' });
    const tok = jwt.sign({ id: inst._id }, process.env.JWT_SECRET);
    assert.equal((await read(enrA._id, tok)).status, 404);
});

test('the old public upload path is not used and the receipt is not in student/instructor lists', async () => {
    const dash = await fetch(base + '/api/student/dashboard', { headers: auth(A.body.token) }).then((r) => r.json());
    const e = dash.enrollments[0];
    assert.equal(e.hasReceipt, true);
    assert.equal(e.receiptUrl, undefined);
    const adminList = await fetch(base + '/api/admin/enrollments', { headers: auth(adminToken) }).then((r) => r.json());
    assert.ok(adminList.some((x) => x.receiptUrl === `/api/receipts/${x._id}`));
});

test('a fake image (wrong file signature) is refused and nothing is stored', async () => {
    const before = await Receipt.countDocuments();
    const r = await checkout('c@t.test', { data: Buffer.from('<html>not an image at all</html>'), type: 'image/png', name: 'x.png' });
    assert.equal(r.status, 400);
    assert.equal(await Receipt.countDocuments(), before);
});

test('student can replace the receipt; another student cannot upload to it', async () => {
    const fd = () => { const f = new FormData(); f.append('screenshot', new Blob([png], { type: 'image/png' }), 'n.png'); return f; };
    const own = await fetch(`${base}/api/student/enrollments/${enrA._id}/receipt`, { method: 'POST', headers: auth(A.body.token), body: fd() });
    assert.equal(own.status, 200);
    assert.equal(await Receipt.countDocuments({ enrollment: enrA._id }), 1);
    const theirs = await fetch(`${base}/api/student/enrollments/${enrA._id}/receipt`, { method: 'POST', headers: auth(B.body.token), body: fd() });
    assert.equal(theirs.status, 404);
});

test('deleting an order deletes its receipt', async () => {
    const r = await fetch(`${base}/api/admin/enrollments/${enrA._id}`, { method: 'DELETE', headers: auth(adminToken) });
    assert.equal(r.status, 200);
    assert.equal(await Receipt.countDocuments({ enrollment: enrA._id }), 0);
});
