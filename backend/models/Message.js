import mongoose from 'mongoose';

// One chat message between a student and one of their teachers.
// A conversation is the (student, instructor) pair, so no separate conversation record is needed.
const messageSchema = new mongoose.Schema({
    student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    instructor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    // Set when the other side opens the conversation.
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
});

messageSchema.index({ student: 1, instructor: 1, createdAt: 1 });

export default mongoose.model('Message', messageSchema);
