import multer from 'multer';
import Receipt from '../models/Receipt.js';

// Vercel serverless rejects requests over ~4.5 MB with a bare 413 before our code runs, so the app limit must stay below it.
const MAX_RECEIPT_SIZE = 4 * 1024 * 1024; // 4 MB
export const RECEIPT_URL_PREFIX = '/api/receipts/';

/** Receipts are kept in memory for the request, then stored privately in the database (never on a public URL). */
export const receiptUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_RECEIPT_SIZE, files: 1 },
    fileFilter: (req, file, cb) => {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
            const err = new Error('Only JPG, PNG or WEBP images are allowed.');
            err.status = 400;
            return cb(err);
        }
        cb(null, true);
    },
});

/** Checks the real file signature, so a renamed file with a fake image type is refused. */
export const detectImageType = (buf) => {
    if (!buf || buf.length < 12) return null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
};

/** Stores (or replaces) the private receipt of an order. Returns the private path, or null when the file is not a real image. */
export const saveReceipt = async ({ enrollmentId, studentId, file }) => {
    const type = detectImageType(file?.buffer);
    if (!type) return null;
    await Receipt.findOneAndUpdate(
        { enrollment: enrollmentId },
        { enrollment: enrollmentId, student: studentId, contentType: type, size: file.buffer.length, data: file.buffer, createdAt: new Date() },
        { upsert: true, setDefaultsOnInsert: true }
    );
    return `${RECEIPT_URL_PREFIX}${enrollmentId}`;
};
