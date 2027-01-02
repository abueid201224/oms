import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Role } from './rbac';

export interface User {
  id: string;
  username: string;
  role: Role;
  passwordHash: string;
  active: boolean;
}

export interface Session {
  user: User;
  expiresAt: number;
}

export interface AuthOptions {
  sessionTtlMs?: number;
  maxFailures?: number;
  lockoutMs?: number;
  now?: () => number;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, saltB64, keyB64] = stored.split('$');
  if (scheme !== 'scrypt' || !n || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(n),
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export type LoginResult =
  | { ok: true; token: string; user: Omit<User, 'passwordHash'> }
  | { ok: false; reason: 'invalid' | 'locked' };

export class AuthService {
  private users = new Map<string, User>();
  private sessions = new Map<string, Session>();
  private failures = new Map<string, { count: number; lockedUntil: number }>();
  private readonly dummyHash = hashPassword(randomBytes(16).toString('hex'));
  private readonly sessionTtlMs: number;
  private readonly maxFailures: number;
  private readonly lockoutMs: number;
  private readonly now: () => number;

  constructor(opts: AuthOptions = {}) {
    this.sessionTtlMs = opts.sessionTtlMs ?? 8 * 60 * 60 * 1000;
    this.maxFailures = opts.maxFailures ?? 5;
    this.lockoutMs = opts.lockoutMs ?? 15 * 60 * 1000;
    this.now = opts.now ?? Date.now;
  }

  addUser(username: string, password: string, role: Role): User {
    if (this.users.has(username)) throw new Error('username_taken');
    if (password.length < 12) throw new Error('password_too_short');
    const user: User = {
      id: `U-${sha256(username).slice(0, 8)}`,
      username,
      role,
      passwordHash: hashPassword(password),
      active: true,
    };
    this.users.set(username, user);
    return user;
  }

  listUsers(): Omit<User, 'passwordHash'>[] {
    return [...this.users.values()].map(({ passwordHash: _omit, ...rest }) => rest);
  }

  login(username: string, password: string): LoginResult {
    const now = this.now();
    const fail = this.failures.get(username);
    if (fail && fail.lockedUntil > now) return { ok: false, reason: 'locked' };

    const user = this.users.get(username);
    // Always run one hash so response time does not reveal whether the username exists.
    const valid = verifyPassword(password, user ? user.passwordHash : this.dummyHash);
    if (!user || !user.active || !valid) {
      const count = (fail && fail.lockedUntil <= now ? fail.count : 0) + 1;
      this.failures.set(username, {
        count,
        lockedUntil: count >= this.maxFailures ? now + this.lockoutMs : 0,
      });
      return { ok: false, reason: count >= this.maxFailures ? 'locked' : 'invalid' };
    }

    this.failures.delete(username);
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(sha256(token), { user, expiresAt: now + this.sessionTtlMs });
    const { passwordHash: _omit, ...publicUser } = user;
    return { ok: true, token, user: publicUser };
  }

  /** Returns the user for a valid, unexpired session token. Tokens are stored only as hashes. */
  resolve(token: string | undefined): User | null {
    if (!token) return null;
    const key = sha256(token);
    const session = this.sessions.get(key);
    if (!session) return null;
    if (session.expiresAt <= this.now()) {
      this.sessions.delete(key);
      return null;
    }
    return session.user.active ? session.user : null;
  }

  getUser(username: string): User | undefined {
    return this.users.get(username);
  }

  activeAdminCount(): number {
    return [...this.users.values()].filter((u) => u.role === 'admin' && u.active).length;
  }

  setRole(username: string, role: Role): void {
    const user = this.users.get(username);
    if (!user) throw new Error('user_not_found');
    user.role = role;
    for (const s of this.sessions.values()) if (s.user.username === username) s.user.role = role;
  }

  /** Disabling ends sessions at once; enabling restores login only, not old sessions. */
  setActive(username: string, active: boolean): void {
    const user = this.users.get(username);
    if (!user) throw new Error('user_not_found');
    if (active) user.active = true;
    else this.deactivate(username);
  }

  /**
   * Bootstrap account from configuration. The password in configuration is authoritative on every start,
   * so a lost admin password is recovered by changing the setting and restarting.
   */
  ensureAdmin(username: string, password: string): void {
    const existing = this.users.get(username);
    if (existing) {
      existing.passwordHash = hashPassword(password);
      existing.role = 'admin';
      existing.active = true;
      return;
    }
    this.addUser(username, password, 'admin');
  }

  /** Users without sessions. Password hashes are included, so the output must be stored with restricted permissions. */
  exportUsers(): User[] {
    return [...this.users.values()].map((u) => ({ ...u }));
  }

  importUsers(list: unknown): void {
    if (!Array.isArray(list)) throw new Error('invalid_users_file');
    this.users.clear();
    for (const raw of list as User[]) {
      if (!raw || typeof raw.username !== 'string' || typeof raw.passwordHash !== 'string') throw new Error('invalid_users_file');
      this.users.set(raw.username, { ...raw, active: raw.active !== false });
    }
  }

  logout(token: string | undefined): void {
    if (token) this.sessions.delete(sha256(token));
  }

  /** Disables a user and ends all of their sessions immediately. */
  deactivate(username: string): void {
    const user = this.users.get(username);
    if (!user) return;
    user.active = false;
    for (const [key, s] of this.sessions) if (s.user.username === username) this.sessions.delete(key);
  }
}
