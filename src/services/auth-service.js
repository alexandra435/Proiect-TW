import crypto from 'node:crypto';
import {
  AppError,
  ValidationError,
  validateEmail,
  validateNonEmptyString,
} from '../domain/validation.js';

const DEMO_PASSWORD = 'demo1234';
const DEMO_EMAILS = [
  'client@marketplace.local',
  'seller1@marketplace.local',
  'seller2@marketplace.local',
  'admin@marketplace.local',
];

const toUser = (row) =>
  row
    ? { id: row.id, email: row.email, fullName: row.full_name, role: row.role, createdAt: row.created_at }
    : null;

const b64Encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

function b64Decode(part) {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  } catch {
    throw new AppError('Token JWT invalid.', 401, 'INVALID_TOKEN');
  }
}

export function hashPassword(password) {
  if (typeof password !== 'string' || !password) {
    throw new ValidationError("Campul 'password' nu poate fi gol.", { field: 'password' });
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;

  const expected = Buffer.from(expectedHex, 'hex');
  if (expected.length === 0) return false;
  const derived = crypto.scryptSync(password, salt, expected.length);
  return derived.length === expected.length && crypto.timingSafeEqual(expected, derived);
}

export function requireRole(user, allowedRoles = []) {
  if (!user) {
    throw new AppError('Autentificare necesara.', 401, 'UNAUTHORIZED');
  }
  const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  if (roles.length > 0 && !roles.includes(user.role)) {
    throw new AppError('Nu ai permisiunea necesara pentru aceasta operatiune.', 403, 'FORBIDDEN');
  }
  return user;
}

export class AuthService {
  constructor(db, config = {}) {
    this.db = db;
    this.jwtSecret = config.jwtSecret ?? 'dev-jwt-secret';
    this.tokenTtlSeconds = config.tokenTtlSeconds ?? 86400;
  }

  signToken(user) {
    const now = Math.floor(Date.now() / 1000);
    const header = b64Encode({ alg: 'HS256', typ: 'JWT' });
    const payload = b64Encode({
      sub: user.id,
      email: user.email,
      role: user.role,
      fullName: user.fullName ?? user.full_name ?? '',
      iat: now,
      exp: now + this.tokenTtlSeconds,
    });
    const sig = crypto.createHmac('sha256', this.jwtSecret).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  verifyToken(token) {
    const parts = typeof token === 'string' ? token.trim().split('.') : [];
    if (parts.length !== 3) {
      throw new AppError('Token JWT invalid.', 401, 'INVALID_TOKEN');
    }

    const [headerPart, payloadPart, sigPart] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.jwtSecret)
      .update(`${headerPart}.${payloadPart}`)
      .digest('base64url');

    const a = Buffer.from(sigPart);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new AppError('Semnatura token JWT invalida.', 401, 'INVALID_TOKEN');
    }

    const header = b64Decode(headerPart);
    const payload = b64Decode(payloadPart);
    if (header?.alg !== 'HS256' || !Number.isInteger(Number(payload?.sub))) {
      throw new AppError('Token JWT invalid.', 401, 'INVALID_TOKEN');
    }
    if (typeof payload.exp !== 'number' || payload.exp <= Math.floor(Date.now() / 1000)) {
      throw new AppError('Token JWT expirat.', 401, 'TOKEN_EXPIRED');
    }

    return {
      id: Number(payload.sub),
      email: payload.email,
      fullName: payload.fullName ?? '',
      role: payload.role,
    };
  }

  getUserById(id) {
    return toUser(
      this.db.prepare('SELECT id, email, full_name, role, created_at FROM users WHERE id = ?').get(id),
    );
  }

  register(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ValidationError('Payload invalid pentru inregistrare.');
    }

    const email = validateEmail(payload.email, 'email');
    const password = validateNonEmptyString(payload.password, 'password', { minLength: 6, maxLength: 128 });
    const fullName = validateNonEmptyString(payload.fullName, 'fullName', { minLength: 2, maxLength: 120 });
    const role = payload.role ? String(payload.role).trim() : 'customer';

    if (role === 'admin') {
      throw new AppError('Inregistrarea ca admin este interzisa.', 403, 'FORBIDDEN_ROLE');
    }
    if (role !== 'customer' && role !== 'seller') {
      throw new ValidationError("Rol invalid. Valori permise: 'customer', 'seller'.", { field: 'role' });
    }
    if (this.db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      throw new AppError('Exista deja un cont cu acest email.', 409, 'EMAIL_ALREADY_EXISTS');
    }

    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO users (email, password_hash, full_name, role) VALUES (?, ?, ?, ?)')
      .run(email, hashPassword(password), fullName, role);

    const user = this.getUserById(Number(lastInsertRowid));
    return { token: this.signToken(user), user };
  }

  login(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ValidationError('Payload invalid pentru autentificare.');
    }

    const email = validateEmail(payload.email, 'email');
    const password = validateNonEmptyString(payload.password, 'password', { minLength: 1, maxLength: 128 });
    const row = this.db
      .prepare('SELECT id, email, password_hash, full_name, role, created_at FROM users WHERE email = ?')
      .get(email);

    if (!row || !verifyPassword(password, row.password_hash)) {
      throw new AppError('Email sau parola incorecta.', 401, 'INVALID_CREDENTIALS');
    }

    const user = toUser(row);
    return { token: this.signToken(user), user };
  }

  listDemoAccounts() {
    const placeholders = DEMO_EMAILS.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT id, email, full_name, role, created_at FROM users WHERE email IN (${placeholders})`)
      .all(...DEMO_EMAILS);
    const byEmail = new Map(rows.map((r) => [r.email, toUser(r)]));
    return DEMO_EMAILS.map((e) => byEmail.get(e))
      .filter(Boolean)
      .map((acc) => ({ ...acc, demoPassword: DEMO_PASSWORD }));
  }
}
