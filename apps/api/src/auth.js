import { randomBytes } from "node:crypto";
import { ForbiddenError } from "./errors.js";
import { repositories } from "./repositories/index.js";
import { hashSessionToken } from "./utils/crypto.js";

const RAW_TTL = Number(process.env.SESSION_TTL_HOURS || 24);
export const SESSION_TTL_HOURS = Math.min(168, Math.max(1, Number.isFinite(RAW_TTL) ? RAW_TTL : 24));

export const ROLES = Object.freeze({
  ADMIN: "admin",
  MANAGER: "manager",
  CATEGORY_USER: "category_user"
});

export function isBusinessWideRole(user) {
  return Boolean(user && (user.role === ROLES.ADMIN || user.role === ROLES.MANAGER));
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    assignedCategory: row.assigned_category || null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at
  };
}

export async function purgeExpiredSessions() {
  await repositories.users.purgeExpiredSessions(new Date().toISOString());
}

export async function createSession(userId) {
  await purgeExpiredSessions();
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000).toISOString();

  await repositories.users.createSession({ tokenHash, userId, expiresAt });

  return { token, expiresAt };
}

export async function revokeSession(tokenHash) {
  await repositories.users.deleteSession(tokenHash);
}

export async function revokeUserSessions(userId) {
  if (!userId) return;
  await repositories.users.deleteSessionsByUserId(userId);
}

export function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : null;
  if (!token || token.length < 32 || token.length > 512) return null;
  return token;
}

export async function requireAuth(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const tokenHash = hashSessionToken(token);
    const row = await repositories.users.findSessionWithUser(tokenHash);

    if (!row) {
      return res.status(401).json({ error: "Invalid or expired session" });
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await revokeSession(tokenHash);
      return res.status(401).json({ error: "Session expired. Please sign in again." });
    }

    if (!row.is_active) {
      await revokeSession(tokenHash);
      return res.status(403).json({ error: "Account is deactivated" });
    }

    req.user = sanitizeUser(row);
    req.sessionTokenHash = tokenHash;
    req.sessionExpiresAt = row.expires_at;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ForbiddenError("Insufficient permissions for this action"));
    }
    next();
  };
}

export function canAccessCategory(user, categoryName) {
  if (!user) return false;
  if (isBusinessWideRole(user)) return true;
  if (user.role === ROLES.CATEGORY_USER) {
    return Boolean(user.assignedCategory && categoryName === user.assignedCategory);
  }
  return false;
}
