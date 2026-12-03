import express from 'express';
import crypto from 'crypto';
import mongoose from 'mongoose';
import Course from '../models/Course.js';
import Attendance from '../models/Attendance.js';
import Page, { PAGE_SLUGS } from '../models/Page.js';
import { isMailConfigured, sendMail } from '../utils/mailer.js';
import { isProduction } from '../config/env.js';
import Instructor from '../models/Instructor.js';
import User from '../models/User.js';
import Enrollment, { STUDENT_LEVELS } from '../models/Enrollment.js';
import { detectCountry, normalizeCountry, findMarket, publicMarket, methodIsUsable, coursePrice } from '../utils/markets.js';
import { upload, fileUrl, discardUpload } from '../config/cloudinary.js';
import { receiptUpload, saveReceipt } from '../utils/receipts.js';
import Receipt from '../models/Receipt.js';
import { stripe } from '../config/stripe.js';
import { FRONTEND_URL } from '../config/env.js';
import { optionalAuth } from '../middleware/authMiddleware.js';
import { authLimiter, checkoutLimiter, formLimiter } from '../middleware/rateLimit.js';
import { authResponse } from '../utils/token.js';
import Consultation from '../models/Consultation.js';
import Setting from '../models/Setting.js';
import { notify, notifyAdmins } from '../utils/notify.js';
import {
    cleanText,
    escapeHtml,
    isValidEmail,
    isValidObjectId,
    isValidPassword,
    normalizeEmail,
    parsePrice,
    validateIdParam,
    PASSWORD_MIN_LENGTH,
} from '../utils/validation.js';

const router = express.Router();
router.param('id', validateIdParam);

const PASSWORD_RULE = `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;

// ---------------------------------------------------------------------------
// Public catalogue
// ---------------------------------------------------------------------------

// Only courses the admin has not hidden. (`$ne: false` also includes older courses without the field.)
const PUBLISHED = { published: mongoose.trusted({ $ne: false }) };

// The price of a course in the visitor's own currency: its USD price times the market's rate.
// Attached to every course as `pricing`, so every page shows what checkout would charge.
const withLocalPricing = async (req, courses) => {
    const country = normalizeCountry(req.query.country) || detectCountry(req) || 'EG';
    const market = await findMarket(country);
    if (!market) return courses;
    const add = (course) => {
        const usd = parsePrice(course.price);
        return { ...course, pricing: { currency: market.currency, amount: usd ? coursePrice(market, usd) : 0 } };
    };
    return Array.isArray(courses) ? courses.map(add) : add(courses);
};

router.get('/courses', async (req, res) => {
    const courses = await Course.find(PUBLISHED).sort({ createdAt: 1 }).lean();
    res.json(await withLocalPricing(req, courses));
});

router.get('/courses/:id', async (req, res) => {
    const course = await Course.findOne({ _id: req.params.id, ...PUBLISHED }).lean();
    if (!course) return res.status(404).json({ success: false, message: 'Course not found.' });
    res.json(await withLocalPricing(req, course));
});

// Only public profile fields – salary / attendance are internal data.
router.get('/instructors', async (req, res) => {
    const instructors = await Instructor.find().select('name rank gender photoUrl bioAr bioEn').sort({ createdAt: 1 }).lean();
    res.json(instructors);
});

// Footer content pages edited by the admin. 404 means "not edited yet" (the website then shows its default text).
router.get('/pages/:slug', async (req, res) => {
    if (!PAGE_SLUGS.includes(req.params.slug)) {
        return res.status(404).json({ success: false, message: 'Not found.' });
    }
    const page = await Page.findOne({ slug: req.params.slug }).select('slug en ar updatedAt').lean();
    if (!page) return res.status(404).json({ success: false, message: 'Not found.' });
    res.json(page);
});

// Live numbers for the home page, counted from the database.
// Contact numbers, payment accounts and social links (edited from the admin Settings page).
router.get('/settings', async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await Setting.getSite());
});

router.get('/stats', async (req, res) => {
    const [students, instructors, courses, classesAttended] = await Promise.all([
        User.countDocuments({ role: 'student' }),
        Instructor.countDocuments(),
        Course.countDocuments(PUBLISHED),
        Attendance.countDocuments({ status: 'Present' }),
    ]);
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ students, instructors, courses, classesAttended });
});

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------

// Everyone who signs up from the website is a student.
// Admins are created with `npm run create-admin`, instructors by an admin.
router.post('/register', authLimiter, async (req, res) => {
    const body = req.body || {};
    const name = cleanText(body.name, 100);
    const email = normalizeEmail(body.email);
    const { password } = body;

    if (!name || !email || !password) {
        return res.status(400).json({ success: false, message: 'Please provide your name, email and password.' });
    }
    if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }
    if (!isValidPassword(password)) {
        return res.status(400).json({ success: false, message: PASSWORD_RULE });
    }

    if (await User.exists({ email })) {
        return res.status(409).json({ success: false, message: 'An account with this email already exists. Please log in.' });
    }

    const user = await User.create({ name, email, password, role: 'student' });
    res.status(201).json(authResponse(user));
});

router.post('/login', authLimiter, async (req, res) => {
    const body = req.body || {};
    const email = normalizeEmail(body.email);

    if (!email || typeof body.password !== 'string') {
        return res.status(400).json({ success: false, message: 'Please provide your email and password.' });
    }

    const user = await User.findOne({ email }).select('+password');
    // Separate answers for an unknown email and a wrong password, as requested by the academy.
    if (!user) {
        return res.status(401).json({ success: false, message: 'No account found for this email. Please sign up first.' });
    }
    if (!(await user.matchPassword(body.password))) {
        return res.status(401).json({ success: false, message: 'Incorrect password. Please try again or reset your password.' });
    }
    if (user.active === false) {
        return res.status(403).json({ success: false, message: 'This account has been suspended. Please contact the academy.' });
    }

    res.json(authResponse(user));
});

// ---------------------------------------------------------------------------
// Forgot / reset password
// ---------------------------------------------------------------------------

const RESET_TOKEN_MINUTES = 60;
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const FORGOT_REPLY = 'If an account exists for this email, we have sent a link to reset the password.';

// Always gives the same answer, so nobody can find out which emails have accounts.
router.post('/forgot-password', formLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!isValidEmail(email)) {
        return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
    }

    const user = await User.findOne({ email });
    if (user) {
        const token = crypto.randomBytes(32).toString('hex');
        user.resetPasswordTokenHash = hashToken(token);
        user.resetPasswordExpires = new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000);
        await user.save();

        const link = `${FRONTEND_URL}/reset-password?token=${token}`;
        if (isMailConfigured()) {
            try {
                await sendMail({
                    to: user.email,
                    subject: 'Reset your password - Tarteel Academy / إعادة تعيين كلمة المرور',
                    html: `
                        <div style="font-family: Arial, sans-serif; max-width: 560px; margin: auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
                            <h2 style="color: #7A1B29;">Tarteel Academy</h2>
                            <p>Hello ${escapeHtml(user.name)},</p>
                            <p>We received a request to reset your password. Click the button below to choose a new one. The link expires in ${RESET_TOKEN_MINUTES} minutes.</p>
                            <p dir="rtl" style="text-align: right;">وصلنا طلب لإعادة تعيين كلمة المرور الخاصة بك. اضغط على الزر لاختيار كلمة مرور جديدة، وتنتهي صلاحية الرابط خلال ${RESET_TOKEN_MINUTES} دقيقة.</p>
                            <p style="text-align: center; margin: 28px 0;">
                                <a href="${link}" style="background: #7A1B29; color: #fff; padding: 12px 28px; border-radius: 999px; text-decoration: none; font-weight: bold;">Reset Password / إعادة التعيين</a>
                            </p>
                            <p style="color: #777; font-size: 13px;">If you did not request this, you can ignore this email. / إذا لم تطلب ذلك فتجاهل هذه الرسالة.</p>
                        </div>`,
                });
            } catch (err) {
                console.error('Password reset email failed:', err.message);
            }
        } else if (!isProduction) {
            // Local development without email settings: print the link so the flow can be tested.
            console.log(`[dev] Password reset link for ${user.email}: ${link}`);
        } else {
            console.error('Password reset requested but email is not configured (EMAIL_USER / EMAIL_PASS).');
        }
    }

    res.json({ success: true, message: FORGOT_REPLY });
});

router.post('/reset-password', authLimiter, async (req, res) => {
    const { token, password } = req.body || {};
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
        return res.status(400).json({ success: false, message: 'This reset link is invalid or has expired.' });
    }
    if (!isValidPassword(password)) {
        return res.status(400).json({ success: false, message: PASSWORD_RULE });
    }

    const user = await User.findOne({
        resetPasswordTokenHash: hashToken(token),
        resetPasswordExpires: mongoose.trusted({ $gt: new Date() }),
    }).select('+resetPasswordTokenHash +resetPasswordExpires');
    if (!user) {
        return res.status(400).json({ success: false, message: 'This reset link is invalid or has expired.' });
    }

    // Saving the new password also signs out every existing session.
    user.password = password;
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpires = undefined;
    await user.save();

    res.json(authResponse(user));
});

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------

/**
 * Finds the student making the purchase:
 *  - logged-in user (valid token)        -> that user
 *  - email already registered            -> only with the correct password
 *  - new email                           -> creates a student account
 * Returns { user } or { status, message } on failure.
 */
const resolveCheckoutUser = async (req, body) => {
    if (req.user) return { user: req.user };

    const email = normalizeEmail(body.email);
    if (!isValidEmail(email)) return { status: 400, message: 'Please enter a valid email address.' };
    if (typeof body.password !== 'string' || !body.password) return { status: 400, message: 'Please enter a password.' };

    const existing = await User.findOne({ email }).select('+password');
    if (existing) {
        if (existing.active === false) {
            return { status: 403, message: 'This account has been suspended. Please contact the academy.' };
        }
        if (!(await existing.matchPassword(body.password))) {
            return {
                status: 401,
                message: 'An account with this email already exists. Please log in first, or enter the correct password for this account.',
            };
        }
        return { user: existing };
    }

    const name = cleanText(body.name, 100);
    if (!name) return { status: 400, message: 'Please enter your full name.' };
    if (!isValidPassword(body.password)) return { status: 400, message: PASSWORD_RULE };

    const user = await User.create({ name, email, password: body.password, role: 'student' });
    return { user };
};

// Country (from the visitor's IP via the hosting proxy; null when unknown), price, currency and the
// payment methods that are enabled and have real data for that market. IP is only a default, never proof.
router.get('/checkout-options', async (req, res) => {
    const detected = detectCountry(req);
    const requested = normalizeCountry(req.query.country);
    const country = requested || detected || 'EG';
    const market = await findMarket(country);
    if (!market) return res.status(503).json({ success: false, message: 'Payments are not set up yet.' });
    const pub = await publicMarket(market);
    // With a courseId, `price` is that course's converted price, matching what /checkout charges.
    if (isValidObjectId(req.query.courseId)) {
        const course = await Course.findOne({ _id: req.query.courseId, ...PUBLISHED }).lean();
        const usd = course ? parsePrice(course.price) : null;
        if (usd !== null) pub.price = coursePrice(market, usd);
    }
    res.json({ detectedCountry: detected, country, market: pub });
});

router.post('/checkout', checkoutLimiter, optionalAuth, receiptUpload.single('screenshot'), async (req, res) => {
    const body = req.body || {};
    const fail = (status, message) => {
        discardUpload(req.file);
        return res.status(status).json({ success: false, message });
    };

    const { courseId } = body;
    if (!isValidObjectId(courseId)) return fail(400, 'Invalid course.');

    const course = await Course.findOne({ _id: courseId, ...PUBLISHED });
    if (!course) return fail(404, 'Course not found.');

    const listPrice = parsePrice(course.price);
    if (listPrice === null) return fail(500, 'This course has an invalid price. Please contact the academy.');
    const isFree = listPrice === 0;

    // Country, currency and price are decided HERE from the admin's market settings: the
    // course's USD price times the market's rate. Whatever the browser displayed is ignored.
    const country = normalizeCountry(body.country) || detectCountry(req) || 'EG';
    const market = await findMarket(country);
    if (!market) return fail(503, 'Payments are not set up yet. Please contact the academy.');
    const price = isFree ? 0 : coursePrice(market, listPrice);

    let paymentMethod = '';
    if (!isFree) {
        const settings = await Setting.getSite();
        const chosen = (market.methods || []).find((m) => m.key === body.paymentMethod);
        if (!chosen || !methodIsUsable(chosen, settings)) {
            return fail(400, 'This payment method is not available in your country. Please choose another one.');
        }
        paymentMethod = chosen.key;
    }
    // Card payments (Stripe) are not offered at this stage: no market method uses them.
    const isCard = false;

    const result = await resolveCheckoutUser(req, body);
    if (!result.user) return fail(result.status, result.message);
    const { user } = result;

    if (user.role !== 'student') return fail(403, 'Only student accounts can enroll in courses.');

    // An unfinished card payment for the same course is replaced; anything else is a duplicate.
    await Enrollment.deleteMany({
        student: user._id,
        course: course._id,
        paymentMethod: 'Credit Card',
        paymentStatus: mongoose.trusted({ $in: ['Pending', 'Failed'] }),
    });
    const duplicate = await Enrollment.exists({
        student: user._id,
        course: course._id,
        paymentStatus: mongoose.trusted({ $in: ['Paid', 'Pending', 'Awaiting Verification'] }),
    });
    if (duplicate) return fail(409, 'You are already enrolled in this course. Check your dashboard.');

    const age = Number.parseInt(body.age, 10);
    const hasReceipt = !isFree && Boolean(req.file);
    const enrollment = new Enrollment({
        student: user._id,
        course: course._id,
        instructor: null,
        status: isFree ? 'Active' : 'Pending',
        // A receipt only moves the order to "Awaiting Verification". Only an admin can set it to Paid.
        paymentStatus: isFree ? 'Paid' : hasReceipt ? 'Awaiting Verification' : 'Pending',
        paymentMethod,
        receiptUrl: '',
        country,
        currency: market.currency,
        amount: price,
        whatsapp: cleanText(body.whatsapp, 30),
        studentAge: age >= 3 && age <= 120 ? age : undefined,
        level: STUDENT_LEVELS.includes(body.level) ? body.level : '',
    });
    if (hasReceipt) {
        // The receipt is stored privately (database), never on a public file URL.
        const privatePath = await saveReceipt({ enrollmentId: enrollment._id, studentId: user._id, file: req.file });
        if (!privatePath) return fail(400, 'The receipt must be a real JPG, PNG or WEBP image.');
        enrollment.receiptUrl = privatePath;
    }
    try {
        await enrollment.save();
    } catch (err) {
        if (hasReceipt) await Receipt.deleteOne({ enrollment: enrollment._id });
        throw err;
    }
    await notifyAdmins(enrollment.receiptUrl ? 'receiptUploaded' : 'newEnrollment', { student: user.name, course: course.title }, '/admin');

    if (!isCard) {
        return res.status(201).json(authResponse(user));
    }

    try {
        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            customer_email: user.email,
            client_reference_id: String(enrollment._id),
            metadata: { enrollmentId: String(enrollment._id) },
            success_url: `${FRONTEND_URL}/dashboard?payment=success`,
            cancel_url: `${FRONTEND_URL}/checkout/${course._id}?payment=cancelled`,
            line_items: [
                {
                    price_data: {
                        currency: String(market.currency).toLowerCase(),
                        product_data: { name: course.title },
                        unit_amount: Math.round(price * 100), // Stripe expects cents
                    },
                    quantity: 1,
                },
            ],
        });
        enrollment.stripeSessionId = session.id;
        await enrollment.save();
        res.status(200).json({ ...authResponse(user), url: session.url });
    } catch (err) {
        await Enrollment.deleteOne({ _id: enrollment._id });
        console.error('Stripe session error:', err.message);
        res.status(502).json({ success: false, message: 'Could not start the card payment. Please try again later.' });
    }
});

// ---------------------------------------------------------------------------
// Free consultation request (emails the admin)
// ---------------------------------------------------------------------------

router.post('/consultation', formLimiter, async (req, res) => {
    const body = req.body || {};
    const name = cleanText(body.name, 100);
    const whatsapp = cleanText(body.whatsapp, 30);
    const age = Number.parseInt(body.age, 10);

    if (!name || !whatsapp || !body.age) {
        return res.status(400).json({ success: false, message: 'All fields are required.' });
    }
    if (!(age >= 3 && age <= 120)) {
        return res.status(400).json({ success: false, message: 'Please enter a valid age.' });
    }
    if (!/^[+\d][\d\s()-]{6,}$/.test(whatsapp)) {
        return res.status(400).json({ success: false, message: 'Please enter a valid WhatsApp number.' });
    }

    // Saved first, so the request reaches the admin page even if the email fails.
    await Consultation.create({ name, age, whatsapp });
    await notifyAdmins('newConsultation', { name }, '/admin/consultations');

    const { ADMIN_EMAIL } = process.env;
    if (!isMailConfigured() || !ADMIN_EMAIL) {
        return res.status(200).json({ success: true, message: 'Consultation request sent successfully.' });
    }

    const safeName = escapeHtml(name);
    const safeWhatsapp = escapeHtml(whatsapp);
    const waDigits = whatsapp.replace(/\D/g, '');

    try {
        await sendMail({
            to: ADMIN_EMAIL,
            subject: `New Free Trial Request - ${name}`,
            html: `
                <div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #ddd; border-radius: 10px; max-width: 600px; margin: auto;">
                    <h2 style="color: #b45309; text-align: center;">New Free Consultation Request</h2>
                    <p style="font-size: 16px;">You have received a new free trial evaluation request from the website.</p>
                    <table style="width: 100%; border-collapse: collapse; margin-top: 20px;">
                        <tr>
                            <th style="text-align: left; padding: 10px; border-bottom: 1px solid #ddd; color: #333;">Student Name:</th>
                            <td style="padding: 10px; border-bottom: 1px solid #ddd;">${safeName}</td>
                        </tr>
                        <tr>
                            <th style="text-align: left; padding: 10px; border-bottom: 1px solid #ddd; color: #333;">Student Age:</th>
                            <td style="padding: 10px; border-bottom: 1px solid #ddd;">${age} Years</td>
                        </tr>
                        <tr>
                            <th style="text-align: left; padding: 10px; border-bottom: 1px solid #ddd; color: #333;">WhatsApp:</th>
                            <td style="padding: 10px; border-bottom: 1px solid #ddd;">
                                <a href="https://wa.me/${waDigits}" style="color: #25D366; font-weight: bold; text-decoration: none;">
                                    ${safeWhatsapp} (Click to Chat)
                                </a>
                            </td>
                        </tr>
                    </table>
                    <p style="text-align: center; margin-top: 30px; font-size: 14px; color: #777;">Tarteel Academy System</p>
                </div>
            `,
        });

        res.status(200).json({ success: true, message: 'Consultation request sent successfully.' });
    } catch (err) {
        // The request is already saved – the admin sees it on the Consultations page.
        console.error('Email sending error:', err.message);
        res.status(200).json({ success: true, message: 'Consultation request sent successfully.' });
    }
});

export default router;
