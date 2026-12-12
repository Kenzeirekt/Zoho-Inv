import { createHash } from "node:crypto";
import { ConflictError, ValidationError } from "../errors.js";

function sortCanonical(value) {
  if (Array.isArray(value)) {
    return value.map(sortCanonical);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const entry = value[key];
      if (entry !== undefined) {
        out[key] = sortCanonical(entry);
      }
    }
    return out;
  }
  return value;
}

export function hashIdempotencyPayload(method, path, body) {
  const sanitizedBody =
    body && typeof body === "object" && !Array.isArray(body)
      ? { ...body }
      : body ?? null;
  if (sanitizedBody && typeof sanitizedBody === "object" && !Array.isArray(sanitizedBody)) {
    delete sanitizedBody.idempotencyKey;
  }
  const canonical = JSON.stringify({
    method: String(method || "POST").toUpperCase(),
    path: String(path || "/"),
    body: sortCanonical(sanitizedBody)
  });
  return createHash("sha256").update(canonical).digest("hex");
}

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:/-]{1,128}$/;

export function extractIdempotencyKey(req) {
  const headerVal = typeof req.get === "function" ? req.get("Idempotency-Key") : undefined;
  const raw = headerVal !== undefined ? headerVal : req.body?.idempotencyKey;
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (!IDEMPOTENCY_KEY_RE.test(trimmed)) {
    throw new ValidationError(
      "Idempotency-Key must be 1-128 characters using only letters, numbers, and . _ : / -"
    );
  }
  return trimmed;
}

export async function runIdempotent({ req, res, repositories, statusCode = 200, action }) {
  const key = extractIdempotencyKey(req);
  if (!key) {
    const body = await action();
    return res.status(statusCode).json(body);
  }

  const userId = req.user?.id;
  if (!userId) {
    throw new ValidationError("Authenticated user is required for Idempotency-Key operations");
  }

  const method = String(req.method || "POST").toUpperCase();
  const path = `${req.baseUrl || ""}${req.path || ""}` || req.originalUrl || "/";
  const requestHash = hashIdempotencyPayload(method, path, req.body);

  const acquired = await repositories.idempotency.acquire({
    key,
    method,
    path,
    userId,
    requestHash
  });

  if (acquired.state === "replay") {
    res.setHeader("Idempotency-Replayed", "true");
    return res.status(Number(acquired.statusCode || statusCode)).json(acquired.body);
  }
  if (acquired.state === "in_progress") {
    throw new ConflictError("A request with this Idempotency-Key is currently in progress; please retry shortly");
  }
  if (acquired.state === "conflict") {
    throw new ConflictError("Idempotency-Key reuse conflict: request payload differs from original request");
  }

  try {
    const result = await repositories.transactionManager.runInTransaction(async () => {
      const body = await action();
      await repositories.idempotency.complete({
        key,
        method,
        path,
        userId,
        responseStatus: statusCode,
        responseBody: body
      });
      return body;
    });
    return res.status(statusCode).json(result);
  } catch (err) {
    try {
      await repositories.idempotency.fail({
        key,
        method,
        path,
        userId,
        errorMessage: err?.message || "Operation failed"
      });
    } catch (_) {
      // Preserve primary domain/transaction error instead of masking it
    }
    throw err;
  }
}
