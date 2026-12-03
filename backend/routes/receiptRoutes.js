import express from 'express';
import Enrollment from '../models/Enrollment.js';
import Receipt from '../models/Receipt.js';
import { protect } from '../middleware/authMiddleware.js';
import { validateIdParam } from '../utils/validation.js';

const router = express.Router();
router.param('enrollmentId', validateIdParam);

// Only the student who owns the order, or an admin, can read a receipt.
// Anyone else (including other students and instructors) gets the same "not found" as a missing receipt.
router.get('/:enrollmentId', protect, async (req, res) => {
    const enrollment = await Enrollment.findById(req.params.enrollmentId).select('student').lean();
    const allowed = enrollment && (req.user.role === 'admin' || String(enrollment.student) === String(req.user._id));
    const receipt = allowed ? await Receipt.findOne({ enrollment: enrollment._id }).select('+data contentType') : null;
    if (!receipt) return res.status(404).json({ success: false, message: 'Receipt not found.' });

    res.set({
        'Content-Type': receipt.contentType,
        'Content-Disposition': 'inline; filename="receipt"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.send(receipt.data);
});

export default router;
