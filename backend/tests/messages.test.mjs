// Inbox attachments + chat email rules. Run with: npm test
// (temporary in-memory MongoDB, synthetic data only, emails go to an in-memory sink)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';

const PORT = 6400 + Math.floor(Math.random() * 300);
let mongod, base, User, Course, Enrollment, Message, mailSink;
let studentToken, instructorToken, adminToken, otherToken, studentId, instructorId;

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 7)]);
const auth = (t) => (t ? { Authorization: `Bearer ${t}` } : {});

const login = async (email) => {
    const r = await fetch(base + '/api/client/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'password123' }) });
    return (await r.json()).token;
};

const sendText = (token, otherId, body) =>
    fetch(`${base}/api/messages/thread/${otherId}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth(token) }, body: JSON.stringify({ body }) });

const sendFile = (token, otherId, { data, type, name, body }) => {
    const fd = new FormData();
    if (body) fd.append('body', body);
    fd.append('file', new Blob([data], { type }), name);
    return fetch(`${base}/api/messages/thread/${otherId}`, { method: 'POST', headers: auth(token), body: fd });
};

before(async () => {
    mongod = await MongoMemoryServer.create();
    process.env.MONGO_URI = mongod.getUri('msgtests');
    process.env.PORT = String(PORT);
    process.env.JWT_SECRET = 'z'.repeat(40);
    process.env.EMAIL_USER = 'academy@t.test';
    process.env.EMAIL_PASS = 'x';
    process.env.MAIL_SINK = '1';
    process.env.FRONTEND_URL = 'http://localhost:5173';
    await import('../server.js');
    base = `http://127.0.0.1:${PORT}`;
    ({ default: User } = await import('../models/User.js'));
    ({ default: Course } = await import('../models/Course.js'));
    ({ default: Enrollment } = await import('../models/Enrollment.js'));
    ({ default: Message } = await import('../models/Message.js'));
    ({ mailSink } = await import('../utils/mailer.js'));
    const mongoose = (await import('mongoose')).default;
    for (let i = 0; i < 50 && mongoose.connection.readyState !== 1; i++) await new Promise((r) => setTimeout(r, 100));

    const student = await User.create({ name: 'Student One', email: 's@t.test', password: 'password123', role: 'student' });
    const instructor = await User.create({ name: 'Sheikh A', email: 'i@t.test', password: 'password123', role: 'instructor' });
    await User.create({ name: 'Admin', email: 'admin@t.test', password: 'password123', role: 'admin' });
    await User.create({ name: 'Other Student', email: 'o@t.test', password: 'password123', role: 'student' });
    const course = await Course.create({ title: 'Course', description: 'd', price: '10', level: 'Beginner' });
    await Enrollment.create({ student: student._id, course: course._id, instructor: instructor._id });
    studentId = student._id;
    instructorId = instructor._id;
    studentToken = await login('s@t.test');
    instructorToken = await login('i@t.test');
    otherToken = await login('o@t.test');
    adminToken = (await (await fetch(base + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@t.test', password: 'password123' }) })).json()).token;
});
after(async () => { await mongod.stop(); process.exit(0); });

test('text messages still work and contacts come from enrollments', async () => {
    const r = await sendText(studentToken, instructorId, 'salam sheikh');
    assert.equal(r.status, 201, await r.text());
    const conv = await (await fetch(base + '/api/messages/conversations', { headers: auth(instructorToken) })).json();
    assert.equal(conv.items.length, 1);
    assert.equal(conv.items[0].unread, 1);
    // an unrelated student has no contacts and cannot write
    const denied = await sendText(otherToken, instructorId, 'hi');
    assert.equal(denied.status, 403);
});

let imageMessageId;
test('an image attachment is stored privately and shown in the thread', async () => {
    const r = await sendFile(studentToken, instructorId, { data: png, type: 'image/png', name: 'homework.png', body: 'my recitation' });
    assert.equal(r.status, 201);
    const body = await r.json();
    imageMessageId = body.message._id;
    assert.equal(body.message.attachment.contentType, 'image/png');
    assert.equal(body.message.attachment.name, 'homework.png');

    const thread = await (await fetch(`${base}/api/messages/thread/${instructorId}`, { headers: auth(studentToken) })).json();
    const m = thread.messages.find((x) => x._id === imageMessageId);
    assert.ok(m.attachment);

    const conv = await (await fetch(base + '/api/messages/conversations', { headers: auth(instructorToken) })).json();
    assert.equal(conv.items[0].lastMessage.hasAttachment, true);
});

test('the attachment is readable only by the two members and admins', async () => {
    const url = `${base}/api/messages/file/${imageMessageId}`;
    const asInstructor = await fetch(url, { headers: auth(instructorToken) });
    assert.equal(asInstructor.status, 200);
    assert.equal(asInstructor.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await asInstructor.arrayBuffer()).equals(png));
    assert.equal((await fetch(url, { headers: auth(studentToken) })).status, 200);
    assert.equal((await fetch(url, { headers: auth(adminToken) })).status, 200);
    const other = await fetch(url, { headers: auth(otherToken) });
    assert.equal(other.status, 404); // same answer as a missing file
    assert.equal((await fetch(url)).status, 401); // signed out
});

test('a voice recording uploads as audio and is served inline', async () => {
    const r = await sendFile(instructorToken, studentId, { data: webm, type: 'audio/webm', name: 'voice note.webm' });
    assert.equal(r.status, 201);
    const body = await r.json();
    assert.equal(body.message.attachment.contentType, 'audio/webm');
    const f = await fetch(`${base}/api/messages/file/${body.message._id}`, { headers: auth(studentToken) });
    assert.equal(f.status, 200);
    assert.equal(f.headers.get('content-type'), 'audio/webm');
    assert.match(f.headers.get('content-disposition'), /^inline/);
});

test('the real bytes decide the type; junk and an empty message are refused', async () => {
    // declared as png but really a pdf: stored as the pdf it is, not refused (pdf is allowed)
    const fake = await sendFile(studentToken, instructorId, { data: Buffer.from('%PDF-1.4 fake content'), type: 'image/png', name: 'x.png' });
    assert.equal(fake.status, 201);
    assert.equal((await fake.json()).message.attachment.contentType, 'application/pdf');
    // html renamed to png is refused outright
    const notImage = await sendFile(studentToken, instructorId, { data: Buffer.from('<html><script>alert(1)</script>'), type: 'image/png', name: 'x.png' });
    assert.equal(notImage.status, 400);
    const empty = await sendText(studentToken, instructorId, '');
    assert.equal(empty.status, 400);
    const noFile = await fetch(`${base}/api/messages/file/000000000000000000000000`, { headers: auth(studentToken) });
    assert.equal(noFile.status, 404);
});

test('chat emails: away-only, one per unread batch, generic content, again after reading', async () => {
    mailSink.length = 0;
    await Message.updateMany({}, { readAt: new Date() }); // clear earlier tests' unread messages
    await User.updateOne({ _id: instructorId }, { $unset: { lastSeenAt: 1 } }); // instructor is away
    const secret = 'dont leak this sentence';
    // instructor has never been active -> email goes out
    await sendText(studentToken, instructorId, secret);
    assert.equal(mailSink.length, 1);
    const mail = mailSink[0];
    assert.equal(mail.to, 'i@t.test');
    assert.ok(mail.html.includes('Student One')); // sender name only
    assert.ok(!mail.html.includes(secret)); // never the message text
    assert.ok(mail.html.includes('http://localhost:5173')); // sign-in link
    // a second message while unread -> no second email
    await sendText(studentToken, instructorId, 'again');
    assert.equal(mailSink.length, 1);
    // instructor opens the conversation (reads it, and is now "online") -> no email
    await (await fetch(`${base}/api/messages/thread/${studentId}`, { headers: auth(instructorToken) })).json();
    await sendText(studentToken, instructorId, 'third');
    assert.equal(mailSink.length, 1);
    // instructor reads and goes away -> the next message emails again
    await (await fetch(`${base}/api/messages/thread/${studentId}`, { headers: auth(instructorToken) })).json();
    await User.updateOne({ _id: instructorId }, { lastSeenAt: new Date(Date.now() - 10 * 60 * 1000) });
    await sendText(studentToken, instructorId, 'fourth');
    assert.equal(mailSink.length, 2);
});
