import { randomBytes } from "node:crypto";
import { db, hashSessionToken } from "./database.js";

const SESSION_TTL_HOURS = Math.max(1, Number(process.env.SESSION_TTL_HOURS || 168));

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

export function purgeExpiredSessions() {
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString());
}

export function createSession(userId) {
  purgeExpiredSessions();
  const token = randomBytes(32).toString("hex");
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000).toISOString();

  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    tokenHash,
    userId,
    expiresAt
  );

  return { token, expiresAt };
}

export function revokeSession(tokenHash) {
  if (!tokenHash) return;
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

export function extractBearerToken(req) {
  const header = req.headers.authorization;
  if (!header || typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function requireAuth(req, res, next) {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const tokenHash = hashSessionToken(token);
    const row = db.prepare(`
      SELECT
        s.token_hash,
        s.expires_at,
        u.id,
        u.username,
        u.email,
        u.full_name,
        u.role,
        u.assigned_category,
        u.is_active,
        u.created_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `).get(tokenHash);

    if (!row) {
      return res.status(401).json({ error: "Invalid or expired session" });
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      revokeSession(tokenHash);
      return res.status(401).json({ error: "Session expired. Please sign in again." });
    }

    if (!row.is_active) {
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
      return res.status(403).json({ error: "Insufficient permissions for this action" });
    }
    next();
  };
}

export function canAccessCategory(user, categoryName) {
  if (!user) return false;
  if (user.role === "manager") return true;
  if (user.role === "category_user") {
    return Boolean(user.assignedCategory && categoryName === user.assignedCategory);
  }
  return false;
}
