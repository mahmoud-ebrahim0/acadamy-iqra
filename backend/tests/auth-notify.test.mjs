// Login/signup messages + notification emails. Run with: npm test
// (temporary in-memory MongoDB, synthetic data only)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PORT = 6100 + Math.floor(Math.random() * 300);
let mongod, base, Notification, User, buildNotificationEmail, emailNotification, notify;

const post = (path, body, headers = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri('antests');
    process.env.PORT = String(PORT);
    process.env.JWT_SECRET = 'y'.repeat(40);
    await import('../server.js');
    base = `http://127.0.0.1:${PORT}`;
    ({ default: Notification } = await import('../models/Notification.js'));
    ({ default: User } = await import('../models/User.js'));
    ({ buildNotificationEmail, emailNotification } = await import('../utils/notificationMail.js'));
    ({ notify } = await import('../utils/notify.js'));
    const mongoose = (await import('mongoose')).default;
    for (let i = 0; i < 50 && mongoose.connection.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 100));

    const r = await post('/api/client/register', { name: 'Ali', email: 'ali@t.test', password: 'password123' });
    assert.equal(r.status, 201);
});
after(async () => { await mongod.stop(); process.exit(0); });

// --- Login / signup messages -------------------------------------------------

test('login with an unknown email says no account exists for it', async () => {
    const r = await post('/api/client/login', { email: 'ghost@t.test', password: 'password123' });
    const body = await r.json();
    assert.equal(r.status, 401);
    assert.equal(body.message, 'No account found for this email. Please sign up first.');
});

test('login with a known email and a wrong password says the password is wrong', async () => {
    const r = await post('/api/client/login', { email: 'ali@t.test', password: 'wrongpass1' });
    const body = await r.json();
    assert.equal(r.status, 401);
    assert.equal(body.message, 'Incorrect password. Please try again or reset your password.');
});

test('login with the right password still works', async () => {
    const r = await post('/api/client/login', { email: 'ali@t.test', password: 'password123' });
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.ok(body.token);
});

test('signup with a taken email says an account already exists', async () => {
    const r = await post('/api/client/register', { name: 'Ali Two', email: 'ali@t.test', password: 'password123' });
    const body = await r.json();
    assert.equal(r.status, 409);
    assert.equal(body.message, 'An account with this email already exists. Please log in.');
});

// --- Email builder -----------------------------------------------------------

test('every notification type builds a bilingual subject and body', async () => {
    const { NOTIFICATION_TYPES } = await import('../models/Notification.js');
    for (const type of NOTIFICATION_TYPES) {
        const mail = buildNotificationEmail(type, { student: 'S', course: 'C', name: 'N', instructor: 'I', amount: '5' }, '/dashboard');
        assert.ok(mail, `${type} should build an email`);
        assert.ok(mail.subject.includes('Tarteel Academy'));
        assert.ok(!mail.subject.includes('{'), `${type} subject keeps a placeholder`);
        assert.ok(!mail.html.includes('{student}'), `${type} body keeps a placeholder`);
        assert.ok(mail.html.includes('dir="rtl"'), `${type} has the Arabic part`);
    }
    assert.equal(buildNotificationEmail('nonsenseType', {}), null);
});

test('email values are HTML-escaped and the link becomes a full URL button', () => {
    const mail = buildNotificationEmail('newEnrollment', { student: '<script>alert(1)</script>', course: 'C"b' }, '/admin');
    assert.ok(!mail.html.includes('<script>'));
    assert.ok(mail.html.includes('&lt;script&gt;'));
    assert.ok(!mail.html.includes('C"b'));
    assert.ok(mail.html.includes('href="http://localhost:5173/admin"'));
});

// --- Sending -----------------------------------------------------------------

test('emailNotification sends one email per recipient with their own greeting', async () => {
    process.env.EMAIL_USER = 'x@t.test';
    process.env.EMAIL_PASS = 'y';
    const sent = [];
    const users = [{ email: 'u1@t.test', name: 'One' }, { email: 'u2@t.test', name: 'Two' }, { name: 'NoEmail' }];
    await emailNotification(users, 'paymentApproved', { course: 'Tajweed' }, '/dashboard/courses', async (m) => { sent.push(m); });
    assert.equal(sent.length, 2);
    assert.deepEqual(sent.map((m) => m.to), ['u1@t.test', 'u2@t.test']);
    assert.ok(sent[0].html.includes('Hello One,'));
    assert.ok(sent[1].html.includes('Hello Two,'));
});

test('emailNotification survives sender failures', async () => {
    await emailNotification([{ email: 'u1@t.test', name: 'One' }], 'payoutPaid', { amount: '10' }, '', async () => { throw new Error('smtp down'); });
});

test('emailNotification sends nothing when mail is not configured', async () => {
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;
    const sent = [];
    await emailNotification([{ email: 'u1@t.test', name: 'One' }], 'payoutPaid', { amount: '10' }, '', async (m) => { sent.push(m); });
    assert.equal(sent.length, 0);
});

test('notify stores the in-app notification and does not throw without mail configured', async () => {
    const u = await User.findOne({ email: 'ali@t.test' });
    await notify(u._id, 'scheduleUpdated', { instructor: 'Sheikh A' }, '/dashboard/courses');
    const n = await Notification.findOne({ user: u._id, type: 'scheduleUpdated' }).lean();
    assert.ok(n);
    assert.equal(n.data.instructor, 'Sheikh A');
    await notify(u._id, 'newMessage', { name: 'Sheikh A' });
    assert.ok(await Notification.exists({ user: u._id, type: 'newMessage' }));
});

test('a chat message is emailed only when the recipient is away from the site', async () => {
    process.env.EMAIL_USER = 'x@t.test';
    process.env.EMAIL_PASS = 'y';
    const away = await User.create({ name: 'Away', email: 'away@t.test', password: 'password123', role: 'student' });
    const sent = [];
    const send = async (m) => { sent.push(m); };

    // no recent activity -> the email goes out
    await notify(away._id, 'newMessage', { name: 'Sheikh A' }, '/dashboard/inbox', send);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'away@t.test');
    assert.ok(sent[0].html.includes('Sheikh A'));

    // seen two minutes ago -> still away? no: inside the window, so no email
    await User.updateOne({ _id: away._id }, { lastSeenAt: new Date() });
    await notify(away._id, 'newMessage', { name: 'Sheikh A' }, '/dashboard/inbox', send);
    assert.equal(sent.length, 1);

    // active ten minutes ago -> away again
    await User.updateOne({ _id: away._id }, { lastSeenAt: new Date(Date.now() - 10 * 60 * 1000) });
    await notify(away._id, 'newMessage', { name: 'Sheikh A' }, '/dashboard/inbox', send);
    assert.equal(sent.length, 2);

    // other notification types are emailed even while online
    await User.updateOne({ _id: away._id }, { lastSeenAt: new Date() });
    await notify(away._id, 'scheduleUpdated', { instructor: 'Sheikh A' }, '/dashboard/courses', send);
    assert.equal(sent.length, 3);
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASS;
});
