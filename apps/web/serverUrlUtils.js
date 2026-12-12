export function isLoopbackHostname(hostname) {
  const clean = String(hostname || "").trim().toLowerCase();
  return clean === "localhost" || clean === "127.0.0.1" || clean === "[::1]";
}

export function isLocalhostUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(
    String(url || "").trim().replace(/\/+$/, "")
  );
}

/**
 * HTTPS is required whenever running inside a Capacitor native shell (where cleartext
 * is disabled) or on any non-local / HTTPS web origin. Plaintext HTTP is only allowed
 * for loopback development origins (`http://localhost` / `http://127.0.0.1`) during
 * non-native local HTTP browser development.
 */
export function isHttpsRequiredForConnection({
  isNative = false,
  pageProtocol = "https:",
  pageHostname = ""
} = {}) {
  if (isNative) return true;
  if (String(pageProtocol || "").toLowerCase() !== "http:") return true;
  return !isLoopbackHostname(pageHostname);
}

export function normalizeServerUrl(url, runtimeContext = {}) {
  const trimmed = String(url || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    throw new Error("Server URL must be a valid URL starting with https:// or http://");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Server URL must use https:// (or http://localhost in local development)");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Server URL must not contain embedded credentials");
  }

  if (parsed.protocol === "http:") {
    const isLocalHttpDev =
      !isHttpsRequiredForConnection(runtimeContext) && isLoopbackHostname(parsed.hostname);
    if (!isLocalHttpDev) {
      throw new Error(
        "Production and Android configurations require an HTTPS backend URL (https://...)."
      );
    }
  }

  const normalizedPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

export function resolveInitialServerUrl({
  savedUrl = "",
  envUrl = "",
  runtimeContext = {}
} = {}) {
  let clearedInvalidSavedUrl = false;

  if (savedUrl && String(savedUrl).trim()) {
    try {
      const normalizedSaved = normalizeServerUrl(savedUrl, runtimeContext);
      if (normalizedSaved) {
        return { apiBaseUrl: normalizedSaved, clearedInvalidSavedUrl };
      }
    } catch (_) {
      clearedInvalidSavedUrl = true;
    }
  }

  if (envUrl && String(envUrl).trim()) {
    try {
      const normalizedEnv = normalizeServerUrl(envUrl, runtimeContext);
      if (normalizedEnv) {
        return { apiBaseUrl: normalizedEnv, clearedInvalidSavedUrl };
      }
    } catch (_) {
      // Ignore insecure/invalid build env URL in production runtime rather than crashing boot
    }
  }

  return { apiBaseUrl: "", clearedInvalidSavedUrl };
}
