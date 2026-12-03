import mongoose from 'mongoose';

// Private attachment of one chat message (voice note, image, file). The bytes live in the
// database and are only served by GET /api/messages/file/:messageId to the conversation's
// two members and to admins, never at a public URL.
const messageFileSchema = new mongoose.Schema({
    message: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true, unique: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    instructor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    contentType: { type: String, required: true, maxlength: 80 },
    name: { type: String, required: true, maxlength: 200 },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true, select: false },
    createdAt: { type: Date, default: Date.now },
});

export default mongoose.model('MessageFile', messageFileSchema);
