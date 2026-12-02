// Local preview: in-memory MongoDB + seeded demo data. Not used in production.
import { MongoMemoryServer } from 'mongodb-memory-server';
const m = await MongoMemoryServer.create();
process.env.MONGO_URI = m.getUri('quran_academy');
process.env.JWT_SECRET = 'x'.repeat(48);
process.env.PORT = process.env.PORT || '5000';
process.env.CORS_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173';
await import('./seed-checkout-demo.mjs');
await import('./server.js');
