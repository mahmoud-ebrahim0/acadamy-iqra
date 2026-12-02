// Seeds a PREVIEW database only (never run against production): demo users, courses, placeholder
// markets/bank data and a few orders in different payment states.
import mongoose from 'mongoose';
await mongoose.connect(process.env.MONGO_URI);
const User = (await import('./models/User.js')).default;
const Course = (await import('./models/Course.js')).default;
const Enrollment = (await import('./models/Enrollment.js')).default;
const Market = (await import('./models/Market.js')).default;
const pw = process.env.DEMO_PW || 'Demo12345!';

const admin = await User.create({ name: 'Demo Admin', email: 'admin@demo.test', password: pw, role: 'admin' });
const student = await User.create({ name: 'Demo Student', email: 'student@demo.test', password: pw, role: 'student' });
const s2 = await User.create({ name: 'Layla Hassan', email: 'layla@demo.test', password: pw, role: 'student' });
const s3 = await User.create({ name: 'Omar Khaled', email: 'omar@demo.test', password: pw, role: 'student' });
const c1 = await Course.create({ title: 'Tajweed Foundations', description: 'Learn the rules of Tajweed step by step.', price: '45', level: 'Beginner', icon: '📖' });
await Course.create({ title: 'Hifz Program', description: 'Guided memorization with a teacher.', price: '60', level: 'Intermediate', icon: '🕌' });

const bank = (cur, extra = {}) => ({ key: 'Bank Transfer', type: 'bank', enabled: true, holder: 'PLACEHOLDER Academy Name', bankName: 'PLACEHOLDER Bank', accountNumber: '0000 0000 0000', iban: 'XX00 PLACEHOLDER 0000 0000 0000', swift: 'PLACEHLD', receivingCurrency: cur, instructions: 'PLACEHOLDER: write your full name in the transfer reference.', instructionsAr: 'نص تجريبي: اكتب اسمك الكامل في خانة المرجع.', ...extra });
await Market.insertMany([
  { code: 'EG', name: 'Egypt', currency: 'EGP', price: 1500, methods: [
    { key: 'InstaPay', type: 'wallet', enabled: true, account: 'PLACEHOLDER@instapay' },
    { key: 'Vodafone Cash', type: 'wallet', enabled: true, account: '01X XXXX XXXX' },
    bank('EGP', { label: 'Bank transfer', labelAr: 'تحويل بنكي' }),
  ] },
  { code: 'SA', name: 'Saudi Arabia', currency: 'SAR', price: 170, methods: [bank('SAR', { label: 'International bank transfer', labelAr: 'تحويل بنكي دولي', showFeesNote: true })] },
  { code: 'DEFAULT', name: 'Other countries', currency: 'USD', price: 45, methods: [bank('USD', { label: 'International bank transfer', labelAr: 'تحويل بنكي دولي', showFeesNote: true })] },
]);

const e = (student_, o) => Enrollment.create({ student: student_._id, course: c1._id, whatsapp: '+20 100 000 0000', studentAge: 20, level: 'Beginner', ...o });
await e(student, { status: 'Pending', paymentStatus: 'Pending', paymentMethod: 'InstaPay', country: 'EG', currency: 'EGP', amount: 1500 });
await e(s2, { status: 'Pending', paymentStatus: 'Awaiting Verification', paymentMethod: 'Bank Transfer', country: 'SA', currency: 'SAR', amount: 170, receiptUrl: 'https://placehold.co/400x600/png?text=Receipt' });
await e(s3, { status: 'Active', paymentStatus: 'Paid', paymentMethod: 'Bank Transfer', country: 'DE', currency: 'USD', amount: 45 });
console.log('SEEDED');
await mongoose.disconnect();
