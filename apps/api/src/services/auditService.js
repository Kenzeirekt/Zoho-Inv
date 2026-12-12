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
  async function record({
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
    try {
      return await repos.auditLogs.record({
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
      });
    } catch (err) {
      console.error("Audit log persistence failed:", err?.message || err);
      return null;
    }
  }

  async function listLogs(filters = {}) {
    return repos.auditLogs.list(filters);
  }

  return {
    record,
    listLogs
  };
}
