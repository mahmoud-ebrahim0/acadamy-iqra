import mongoose from 'mongoose';

// Private payment receipt. The image bytes live in the database and are only served by
// GET /api/receipts/:enrollmentId to the order's student and to admins. One receipt per order.
const receiptSchema = new mongoose.Schema({
    enrollment: { type: mongoose.Schema.Types.ObjectId, ref: 'Enrollment', required: true, unique: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    contentType: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true, select: false },
    createdAt: { type: Date, default: Date.now },
});

export default mongoose.model('Receipt', receiptSchema);
