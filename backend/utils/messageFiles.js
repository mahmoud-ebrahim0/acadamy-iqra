import multer from 'multer';

// Vercel serverless rejects requests over ~4.5 MB with a bare 413 before our code runs, so the app limit must stay below it.
const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4 MB

/** Chat attachments are kept in memory for the request, then stored privately in the database. */
export const messageFileUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE, files: 1 },
});
export const MESSAGE_FILE_MAX = MAX_FILE_SIZE;

// Signatures of the allowed types. The real bytes decide, not the name or the declared type,
// so a renamed file with a fake type is refused.
const ascii = (buf, from, to) => buf.subarray(from, to).toString('latin1');

/** Returns the canonical content type of the file, or null when its type is not allowed. */
export const detectFileType = (buf) => {
    if (!buf || buf.length < 12) return null;
    // Images
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (ascii(buf, 0, 4) === 'GIF8') return 'image/gif';
    if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
    // Audio (voice notes) and small media
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
    if (ascii(buf, 0, 4) === 'OggS') return 'audio/ogg';
    if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return 'audio/wav';
    if (ascii(buf, 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
    if (ascii(buf, 4, 8) === 'ftyp') return 'audio/mp4'; // m4a / mp4 audio (Safari voice memos)
    // Documents
    if (ascii(buf, 0, 5) === '%PDF-') return 'application/pdf';
    if (ascii(buf, 0, 2) === 'PK' && buf[2] === 3 && buf[3] === 4) return 'application/zip'; // docx/xlsx/pptx
    return null;
};

/** Display kind for the website: image, audio or a generic download. */
export const fileKind = (contentType) =>
    contentType.startsWith('image/') ? 'image' : contentType.startsWith('audio/') ? 'audio' : 'file';
