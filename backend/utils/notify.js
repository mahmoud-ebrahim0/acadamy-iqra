import Notification from '../models/Notification.js';
import mongoose from 'mongoose';
import User from '../models/User.js';
import { emailNotification } from './notificationMail.js';

const clean = (data = {}) => Object.fromEntries(
    Object.entries(data)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => [k, String(v).slice(0, 200)])
);

/**
 * Creates in-site notifications. Never throws: a failed notification must not break the
 * action that triggered it (payment, report…).
 */
// A chat message is emailed only when the recipient has been away from the site
// for longer than this (the bell polls every minute while a tab is visible).
const ONLINE_WINDOW_MS = 2 * 60 * 1000;

export const notify = async (userIds, type, data = {}, link = '', send) => {
    try {
        const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))];
        if (!ids.length) return;
        const cleaned = clean(data);
        await Notification.insertMany(ids.map((user) => ({ user, type, data: cleaned, link })));
        // The same notification also goes out by email.
        let users = await User.find({ _id: mongoose.trusted({ $in: ids }) }).select('email name lastSeenAt').lean();
        // Chat messages: only when the recipient is away (the in-app notification is already
        // limited to one per unread conversation, so this is never one email per message).
        if (type === 'newMessage') {
            users = users.filter((u) => !u.lastSeenAt || Date.now() - new Date(u.lastSeenAt).getTime() > ONLINE_WINDOW_MS);
        }
        await emailNotification(users, type, cleaned, link, send);
    } catch (err) {
        console.error('Notification error:', err.message);
    }
};

/** Notifies every admin account. */
export const notifyAdmins = async (type, data = {}, link = '') => {
    try {
        const admins = await User.find({ role: 'admin', active: mongoose.trusted({ $ne: false }) }).select('_id').lean();
        await notify(admins.map((a) => a._id), type, data, link);
    } catch (err) {
        console.error('Notification error:', err.message);
    }
};
