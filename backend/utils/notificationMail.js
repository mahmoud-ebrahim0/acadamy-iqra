import { isMailConfigured, sendMail } from './mailer.js';
import { escapeHtml } from './validation.js';
import { FRONTEND_URL } from '../config/env.js';

// Bilingual subject + body per notification type. {placeholder}s come from the
// notification's data map (same keys the website uses).
const TEMPLATES = {
    newMessage: {
        subject: 'New message / رسالة جديدة',
        en: 'New message from {name}.',
        ar: 'رسالة جديدة من {name}.',
    },
    newConsultation: {
        subject: 'New free trial request / طلب حصة تجريبية',
        en: 'New free trial request from {name}.',
        ar: 'طلب حصة تجريبية جديد من {name}.',
    },
    newEnrollment: {
        subject: 'New enrollment / اشتراك جديد',
        en: '{student} enrolled in "{course}".',
        ar: '{student} اشترك في "{course}".',
    },
    receiptUploaded: {
        subject: 'New transfer receipt / إيصال تحويل جديد',
        en: '{student} sent a transfer receipt for "{course}".',
        ar: '{student} أرسل إيصال تحويل لكورس "{course}".',
    },
    newPayoutRequest: {
        subject: 'New payout request / طلب صرف جديد',
        en: '{instructor} requested a payout of {amount}.',
        ar: '{instructor} طلب صرف {amount}.',
    },
    paymentApproved: {
        subject: 'Payment confirmed / تم تأكيد الدفع',
        en: 'Your payment for "{course}" was confirmed. Welcome aboard!',
        ar: 'تم تأكيد دفعك لكورس "{course}". أهلاً بيك!',
    },
    paymentRejected: {
        subject: 'Payment needs review / الدفع يحتاج مراجعة',
        en: 'We could not confirm your payment for "{course}". Please check your transfer and upload the receipt again.',
        ar: 'لم نتمكن من تأكيد دفعك لكورس "{course}". راجع التحويل وارفع الإيصال مرة أخرى.',
    },
    instructorAssigned: {
        subject: 'Your teacher was assigned / تم تعيين معلمك',
        en: '{instructor} is now your teacher for "{course}".',
        ar: '{instructor} بقى معلمك في "{course}".',
    },
    scheduleUpdated: {
        subject: 'Schedule updated / تحديث المواعيد',
        en: '{instructor} updated your class schedule.',
        ar: '{instructor} حدّث مواعيد حصصك.',
    },
    newReport: {
        subject: 'New class report / تقرير حصة جديد',
        en: '{instructor} wrote a new class report for you.',
        ar: '{instructor} كتب لك تقرير حصة جديد.',
    },
    newStudent: {
        subject: 'New student / طالب جديد',
        en: 'New student: {student} ("{course}").',
        ar: 'طالب جديد: {student} ("{course}").',
    },
    payoutPaid: {
        subject: 'Payout paid / تم الصرف',
        en: 'Your payout of {amount} was paid.',
        ar: 'تم صرف {amount} لك.',
    },
    payoutRejected: {
        subject: 'Payout rejected / رفض الصرف',
        en: 'Your payout request of {amount} was rejected.',
        ar: 'تم رفض طلب صرف {amount}.',
    },
};

const fill = (template, data = {}) =>
    template.replace(/\{(\w+)\}/g, (_, key) => escapeHtml(String(data[key] ?? '')));

/**
 * Builds the bilingual email for a notification, or null when this type gets no email.
 * `name` is the recipient's first greeting; `link` becomes a full URL button.
 */
export const buildNotificationEmail = (type, data = {}, link = '', name = '') => {
    const tpl = TEMPLATES[type];
    if (!tpl) return null;
    const url = link ? `${FRONTEND_URL}${link}` : '';
    const greeting = name ? `Hello ${escapeHtml(name)},` : 'Hello,';
    const html = `
        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
            <h2 style="color: #7A1B29;">Tarteel Academy</h2>
            <p>${greeting}</p>
            <p>${fill(tpl.en, data)}</p>
            <p dir="rtl" style="text-align: right;">${fill(tpl.ar, data)}</p>
            ${url ? `<p style="text-align: center; margin: 28px 0;">
                <a href="${escapeHtml(url)}" style="background: #7A1B29; color: #fff; padding: 12px 28px; border-radius: 999px; text-decoration: none; font-weight: bold;">Open / فتح</a>
            </p>` : ''}
            <p style="color: #777; font-size: 13px;">You also have this notification on the website. / هذا الإشعار موجود أيضاً على الموقع.</p>
        </div>`;
    return { subject: `${tpl.subject} - Tarteel Academy`, html };
};

/**
 * Emails a notification to its recipients. Never throws and never sends when mail
 * is not configured: a failed email must not break the action that triggered it.
 */
export const emailNotification = async (users, type, data = {}, link = '', send = sendMail) => {
    try {
        if (!isMailConfigured()) return;
        const mail = buildNotificationEmail(type, data, link);
        if (!mail) return;
        for (const user of users) {
            if (!user?.email) continue;
            try {
                await send({
                    to: user.email,
                    subject: mail.subject,
                    html: buildNotificationEmail(type, data, link, user.name).html,
                });
            } catch (err) {
                console.error('Notification email failed:', err.message);
            }
        }
    } catch (err) {
        console.error('Notification email failed:', err.message);
    }
};
