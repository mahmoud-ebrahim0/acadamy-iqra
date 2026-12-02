import mongoose from 'mongoose';

export const PAYMENT_METHODS = ['Vodafone Cash', 'InstaPay', 'Credit Card', 'Bank Transfer'];
export const PAYMENT_STATUSES = ['Paid', 'Pending', 'Awaiting Verification', 'Rejected', 'Failed', 'Refunded'];
export const STUDENT_LEVELS = ['Beginner', 'Memorized Some', 'Advanced'];

const enrollmentSchema = new mongoose.Schema({
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
    instructor: { type: mongoose.Schema.Types.ObjectId, ref: 'Instructor', required: false },
    // Free-text class time (set by the admin). Used when no structured schedule is set.
    scheduleTime: { type: String, default: '' },
    // Structured schedule (set by the instructor): week days 0 = Sunday ... 6 = Saturday, and "HH:MM" (24h).
    scheduleDays: { type: [{ type: Number, min: 0, max: 6 }], default: [] },
    scheduleClock: { type: String, default: '', match: /^$|^([01]\d|2[0-3]):[0-5]\d$/ },
    zoomLink: { type: String, default: '' },
    progressPercentage: { type: Number, default: 0, min: 0, max: 100 },
    currentAyahOrLesson: { type: String, default: 'Beginning' },
    status: { type: String, enum: ['Active', 'Completed', 'Pending'], default: 'Active' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'Pending' },
    // Free text: the method key configured in the admin Payments page (validated against it at checkout).
    paymentMethod: { type: String, trim: true, maxlength: 40, default: '' },
    receiptUrl: { type: String, default: '' },
    // Market chosen at checkout and the price/currency charged. Saved once so later price changes never alter old orders.
    country: { type: String, default: '' },
    currency: { type: String, default: '' },
    amount: { type: Number, min: 0 },
    // Optional note from the admin (e.g. why a receipt was rejected).
    paymentNote: { type: String, trim: true, maxlength: 300, default: '' },
    stripeSessionId: { type: String, index: true, sparse: true },
    // Details collected on the checkout form so the academy can contact the student.
    whatsapp: { type: String, default: '' },
    studentAge: { type: Number, min: 3, max: 120 },
    level: { type: String, enum: [...STUDENT_LEVELS, ''], default: '' },
    enrolledAt: { type: Date, default: Date.now }
});

export default mongoose.model('Enrollment', enrollmentSchema);
