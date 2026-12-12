export function isLoopbackHostname(hostname) {
  const clean = String(hostname || "").trim().toLowerCase();
  return clean === "localhost" || clean === "127.0.0.1" || clean === "[::1]";
}

export function isLocalhostUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(
    String(url || "").trim().replace(/\/+$/, "")
  );
}

export function isLanIpv4Url(url) {
  return /^https?:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
    String(url || "").trim().replace(/\/+$/, "")
  );
}

/**
 * Determines whether HTTPS is required for server connection based on runtime context:
 * - Android Debug APK: allows HTTP (LAN / IP or hostname)
 * - Android Release APK: requires HTTPS
 * - Local browser development: allows HTTP loopback
 * - Hosted production web: requires HTTPS
 */
export function isHttpsRequiredForConnection({
  isNative = false,
  isDebugBuild = false,
  pageProtocol = "https:",
  pageHostname = ""
} = {}) {
  if (isNative) {
    return !isDebugBuild;
  }
  const cleanProtocol = String(pageProtocol || "").toLowerCase().replace(/:$/, "");
  if (!isLoopbackHostname(pageHostname)) {
    return true;
  }
  if (cleanProtocol === "http" && isLoopbackHostname(pageHostname)) {
    return false;
  }
  return true;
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
    throw new Error("Server URL must use https:// (or http:// in Android debug / local dev)");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Server URL must not contain embedded credentials");
  }

  if (parsed.protocol === "http:") {
    const httpsRequired = isHttpsRequiredForConnection(runtimeContext);
    const isAllowedHttp =
      !httpsRequired && (
        isLoopbackHostname(parsed.hostname) ||
        (Boolean(runtimeContext.isNative && runtimeContext.isDebugBuild) && isLanIpv4Url(trimmed))
      );
    if (!isAllowedHttp) {
      if (runtimeContext.isNative) {
        throw new Error("Production Android APK builds require an HTTPS backend URL (https://...).");
      }
      throw new Error("Production and hosted web configurations require an HTTPS backend URL (https://...).");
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
