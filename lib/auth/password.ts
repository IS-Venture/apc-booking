/**
 * Staff password hashing with Node's built-in scrypt (memory-hard, no native dependency).
 * Stored format: scrypt$<logN>$<r>$<p>$<salt base64url>$<hash base64url>, so the cost can be
 * raised later and old hashes still verify.
 */
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";

const LOG_N = 15; // N = 32768
const R = 8;
const P = 1;
const KEY_LEN = 64;
const MAX_MEM = 128 * 1024 * 1024;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 200;

function derive(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const opts: ScryptOptions = { N: 2 ** logN, r, p, maxmem: MAX_MEM };
  return new Promise((resolve, reject) => scrypt(password.normalize("NFKC"), salt, KEY_LEN, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, LOG_N, R, P);
  return `scrypt$${LOG_N}$${R}$${P}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [logN, r, p] = parts.slice(1, 4).map(Number);
  if (![logN, r, p].every(Number.isInteger) || logN < 10 || logN > 20) return false;
  const expected = Buffer.from(parts[5], "base64url");
  const key = await derive(password, Buffer.from(parts[4], "base64url"), logN, r, p);
  return expected.length === key.length && timingSafeEqual(expected, key);
}

/** A hash of a random password: verified against when the email is unknown, so timing does not reveal accounts. */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(16).toString("hex"));
  return dummy;
}

/** Spanish error text for a new password that does not meet the rules, or null when it is fine. */
export function passwordProblem(password: string, opts: { email?: string; name?: string } = {}): string | null {
  if (password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return `La contraseña puede tener como máximo ${PASSWORD_MAX} caracteres.`;
  if (new Set(password).size < 4) return "La contraseña es demasiado sencilla.";
  const low = password.toLowerCase();
  const local = opts.email?.split("@")[0]?.toLowerCase();
  if ((local && local.length >= 4 && low.includes(local)) || COMMON.has(low)) return "La contraseña es demasiado fácil de adivinar.";
  return null;
}

const COMMON = new Set([
  "1234567890", "12345678910", "0123456789", "qwertyuiop", "contraseña", "contrasena", "contraseña1", "password123", "password1234",
  "passwordpassword", "abcdefghij", "1111111111", "apcstudio1", "apcstudio123", "anapaulacelis", "maquillaje1", "maquillaje123",
]);
