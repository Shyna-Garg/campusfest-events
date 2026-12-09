import { hashPassword, openDatabase } from './db.js';

if (process.env.SECURE_COOKIES === 'true' || process.env.NODE_ENV === 'production') {
  throw new Error('Demo credentials are for local development only.');
}

const db = openDatabase(process.env.DATABASE_PATH || 'data/campusfest.sqlite');
const email = 'demo@campusfest.example';
const password = 'CampusFest-demo-2026';
const result = db.prepare(`
  INSERT INTO organizations (name,email,phone,description,logo,password_hash)
  VALUES (?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING
`).run('CampusFest Demo Society', email, '+91 90000 00000', 'A local demo organization.', '', hashPassword(password));
db.close();
console.log(result.changes
  ? 'Local demo account created. See README.md for credentials.'
  : 'An account already exists at the demo email. Its password was kept.');
