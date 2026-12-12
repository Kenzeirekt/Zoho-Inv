import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const SCRYPT_OPTIONS = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  maxmem: 64 * 1024 * 1024
});

export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(String(password), salt, 64, SCRYPT_OPTIONS).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== "string") return false;
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, hexDigest] = parts;
  if (!salt || !hexDigest || !/^[0-9a-f]+$/i.test(hexDigest)) return false;
  const expected = Buffer.from(hexDigest, "hex");
  if (expected.length !== 64) return false;
  const actual = scryptSync(String(password), salt, 64, SCRYPT_OPTIONS);
  return timingSafeEqual(expected, actual);
}

// Used to equalize login response timing when a username/email does not exist
export const DUMMY_PASSWORD_HASH = hashPassword(`dummy-${randomBytes(16).toString("hex")}`);

export function hashSessionToken(token) {
  return createHash("sha256").update(String(token)).digest("hex");
}
