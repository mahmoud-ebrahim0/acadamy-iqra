// Seeds demo users/messages into the database in MONGO_URI (preview database only).

const mongoose = (await import('mongoose')).default;
await mongoose.connect(process.env.MONGO_URI);
const User = (await import('./models/User.js')).default;
const Course = (await import('./models/Course.js')).default;
const Enrollment = (await import('./models/Enrollment.js')).default;
const Message = (await import('./models/Message.js')).default;
const pw = process.env.DEMO_PW || 'Demo12345!';
const teacher = await User.create({ name: 'Sheikh Abdullah Al-Masri', email: 'teacher@demo.test', password: pw, role: 'instructor' });
const teacher2 = await User.create({ name: 'Ustadha Fatima Zahra', email: 'teacher2@demo.test', password: pw, role: 'instructor' });
const student = await User.create({ name: 'Yusuf Ahmed', email: 'student@demo.test', password: pw, role: 'student' });
const student2 = await User.create({ name: 'Aisha Khaled', email: 'student2@demo.test', password: pw, role: 'student' });
const c1 = await Course.create({ title: 'Quran Memorization (Hifz) for Beginners', level: 'Beginner', description: 'demo', price: 50, icon: '📖' });
const c2 = await Course.create({ title: 'Advanced Tajweed Rules', level: 'Advanced', description: 'demo', price: 70, icon: '🎙️' });
await Enrollment.create({ student: student._id, course: c1._id, instructor: teacher._id, paymentStatus: 'Paid' });
await Enrollment.create({ student: student._id, course: c2._id, instructor: teacher2._id, paymentStatus: 'Paid' });
await Enrollment.create({ student: student2._id, course: c1._id, instructor: teacher._id, paymentStatus: 'Paid' });
const t0 = Date.now() - 3600e3;
const msgs = [
  [student, teacher, 'السلام عليكم يا شيخ، ممكن أغير ميعاد حصة الخميس؟'],
  [teacher, student, 'وعليكم السلام ورحمة الله. تمام، يناسبك الجمعة بعد العصر؟'],
  [student, teacher, 'ماشي جدا، جزاك الله خيرا'],
  [teacher2, student, 'Please review Surah Al-Mulk before our next Tajweed class.'],
];
let i = 0;
for (const [from, to, body] of msgs) {
  const isS = from.role === 'student';
  await Message.create({ student: isS ? from._id : to._id, instructor: isS ? to._id : from._id, sender: from._id, body, createdAt: new Date(t0 + i++ * 600e3), readAt: i === 3 || i === 4 ? null : new Date() });
}
console.log('SEEDED');
await mongoose.disconnect();
