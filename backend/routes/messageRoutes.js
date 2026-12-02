import express from 'express';
import mongoose from 'mongoose';
import Enrollment from '../models/Enrollment.js';
import Message from '../models/Message.js';
import User from '../models/User.js';
import { protect, authorize } from '../middleware/authMiddleware.js';
import { notify } from '../utils/notify.js';
import { cleanText, validateIdParam } from '../utils/validation.js';

// Inbox: private messages between a student and their teachers.
// A student can only write to a teacher who teaches them, and a teacher only to their own students.
const router = express.Router();
router.param('otherId', validateIdParam);
router.use(protect, authorize('student', 'instructor'));

const PAGE_LIMIT = 200;

/** Splits the pair into {student, instructor} ids from the logged-in user's point of view. */
const pairFor = (user, otherId) =>
    user.role === 'student' ? { student: user._id, instructor: otherId } : { student: otherId, instructor: user._id };

/** People the user is allowed to talk to (taken from enrollments). */
const loadContacts = async (user) => {
    const isStudent = user.role === 'student';
    const filter = isStudent ? { student: user._id, instructor: mongoose.trusted({ $ne: null }) } : { instructor: user._id };
    const enrollments = await Enrollment.find(filter).populate('course', 'title').lean();
    const otherKey = isStudent ? 'instructor' : 'student';
    const ids = [...new Set(enrollments.map((e) => String(e[otherKey])).filter((id) => id && id !== 'undefined'))];
    const users = await User.find({ _id: mongoose.trusted({ $in: ids }), active: mongoose.trusted({ $ne: false }) }).select('name').lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    const courses = {};
    for (const e of enrollments) {
        const id = String(e[otherKey]);
        (courses[id] ||= new Set()).add(e.course?.title || '');
    }
    return ids.filter((id) => byId.has(id)).map((id) => ({
        _id: id,
        name: byId.get(id).name,
        courses: [...courses[id]].filter(Boolean),
    }));
};

const isAllowedContact = async (user, otherId) => {
    const pair = pairFor(user, otherId);
    return Boolean(await Enrollment.exists({ student: pair.student, instructor: pair.instructor }));
};

// Conversation list: every allowed contact with the last message and the unread count.
router.get('/conversations', async (req, res) => {
    const contacts = await loadContacts(req.user);
    const isStudent = req.user.role === 'student';
    const otherKey = isStudent ? 'instructor' : 'student';
    const mineKey = isStudent ? 'student' : 'instructor';
    const messages = await Message.find({ [mineKey]: req.user._id }).sort({ createdAt: -1 }).lean();
    const last = new Map();
    const unread = new Map();
    for (const m of messages) {
        const key = String(m[otherKey]);
        if (!last.has(key)) last.set(key, m);
        if (!m.readAt && String(m.sender) !== String(req.user._id)) unread.set(key, (unread.get(key) || 0) + 1);
    }
    const items = contacts.map((c) => ({
        ...c,
        lastMessage: last.has(c._id) ? { body: last.get(c._id).body, createdAt: last.get(c._id).createdAt, mine: String(last.get(c._id).sender) === String(req.user._id) } : null,
        unread: unread.get(c._id) || 0,
    }));
    items.sort((a, b) => new Date(b.lastMessage?.createdAt || 0) - new Date(a.lastMessage?.createdAt || 0) || a.name.localeCompare(b.name));
    res.json({ success: true, items, unread: items.reduce((n, c) => n + c.unread, 0) });
});

// One conversation. Opening it marks the other side's messages as read.
router.get('/thread/:otherId', async (req, res) => {
    if (!(await isAllowedContact(req.user, req.params.otherId))) {
        return res.status(403).json({ success: false, message: 'You can only message your own teachers or students.' });
    }
    const pair = pairFor(req.user, req.params.otherId);
    await Message.updateMany({ ...pair, sender: mongoose.trusted({ $ne: req.user._id }), readAt: null }, { readAt: new Date() });
    const messages = await Message.find(pair).sort({ createdAt: -1 }).limit(PAGE_LIMIT).lean();
    res.json({
        success: true,
        messages: messages.reverse().map((m) => ({ _id: m._id, body: m.body, createdAt: m.createdAt, readAt: m.readAt, mine: String(m.sender) === String(req.user._id) })),
    });
});

router.post('/thread/:otherId', async (req, res) => {
    const body = cleanText(req.body?.body, 2000);
    if (!body) return res.status(400).json({ success: false, message: 'Write a message first.' });
    if (!(await isAllowedContact(req.user, req.params.otherId))) {
        return res.status(403).json({ success: false, message: 'You can only message your own teachers or students.' });
    }
    const pair = pairFor(req.user, req.params.otherId);
    const message = await Message.create({ ...pair, sender: req.user._id, body });
    // Notify only when there is no unread message from us already waiting (avoids a flood).
    const earlier = await Message.countDocuments({ ...pair, sender: req.user._id, readAt: null, _id: mongoose.trusted({ $ne: message._id }) });
    if (!earlier) {
        await notify(req.params.otherId, 'newMessage', { name: req.user.name }, req.user.role === 'student' ? `/instructor?tab=inbox&with=${req.user._id}` : `/dashboard/inbox?with=${req.user._id}`);
    }
    res.status(201).json({ success: true, message: { _id: message._id, body: message.body, createdAt: message.createdAt, readAt: null, mine: true } });
});

export default router;
