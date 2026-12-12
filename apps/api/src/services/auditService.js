import { AppError, AuditPersistenceError } from "../errors.js";

const SENSITIVE_KEY_RE = /^(password|password_hash|passwordHash|token|tokenHash|token_hash|authorization|apiKey|api_key|secret|audioData|imageData|sessionTokenHash)$/i;

export function redactAuditValue(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (depth > 5) return "[truncated]";
  if (typeof value === "string") {
    if (/^data:image\//i.test(value)) return "[image-data-url-omitted]";
    if (/^data:audio\//i.test(value)) return "[audio-data-url-omitted]";
    if (value.length > 500) return `${value.slice(0, 500)}...[truncated]`;
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((entry) => redactAuditValue(entry, depth + 1));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[redacted]";
      } else if (v !== undefined) {
        out[k] = redactAuditValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function createAuditService(repos) {
  function buildPayload({
    user = null,
    operationType,
    entityType = null,
    entityId = null,
    category = null,
    previousValue = null,
    newValue = null,
    status = "success",
    errorMessage = null,
    ipAddress = null
  }) {
    if (!operationType || typeof operationType !== "string") {
      throw new AuditPersistenceError("Audit log operationType is required");
    }
    return {
      userId: user?.id ?? null,
      username: user?.username ?? null,
      userRole: user?.role ?? null,
      operationType,
      entityType,
      entityId,
      category,
      previousValue: redactAuditValue(previousValue),
      newValue: redactAuditValue(newValue),
      status,
      errorMessage: errorMessage ? String(errorMessage).slice(0, 500) : null,
      ipAddress: ipAddress || null
    };
  }

  /**
   * Strict audit persistence for critical state-changing business operations.
   * Must be called inside the active repository transaction so any failure rolls back
   * both the business mutation and the HTTP/service call without reporting success.
   */
  async function recordStrict(entry) {
    try {
      const payload = buildPayload(entry);
      const saved = await repos.auditLogs.record(payload);
      if (!saved || !saved.id) {
        throw new AuditPersistenceError("Audit log persistence failed to return a saved record");
      }
      return saved;
    } catch (err) {
      console.error("Critical audit log persistence failed:", err?.message || err);
      if (err instanceof AppError) {
        throw err;
      }
      throw new AuditPersistenceError(
        `Audit log could not be persisted (${err?.message || "storage error"})`
      );
    }
  }

  /**
   * Best-effort audit persistence for authentication failures, authorization denials (403),
   * and sign-outs where logging errors must not mask the primary security response.
   */
  async function recordBestEffort(entry) {
    try {
      const payload = buildPayload(entry);
      return await repos.auditLogs.record(payload);
    } catch (err) {
      console.error("Best-effort audit log persistence failed:", err?.message || err);
      return null;
    }
  }

  async function listLogs(filters = {}) {
    return repos.auditLogs.list(filters);
  }

  return {
    record: recordStrict,
    recordStrict,
    recordBestEffort,
    listLogs
  };
}
