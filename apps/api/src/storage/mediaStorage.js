import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i;

/**
 * Storage abstraction separating binary media objects from relational database columns.
 * - `local`: Preserves base64 data URLs / HTTPS URLs directly in development SQLite.
 * - `stratus`: Stores images in Zoho Catalyst Stratus buckets (replacing sunset File Store)
 *   so Catalyst Data Store only stores compact object keys (< 255 chars vs Data Store's 10k char Text limit).
 */
export function createMediaStorage({
  adapter = process.env.MEDIA_STORAGE_ADAPTER || "local",
  stratusBucket = process.env.CATALYST_STRATUS_BUCKET || "stockwise-media",
  getCatalystApp = null
} = {}) {
  async function persistItemImage(imageValue, itemId) {
    if (!imageValue) return null;
    if (adapter === "local") {
      return imageValue;
    }

    if (adapter === "stratus") {
      if (/^https:\/\//i.test(imageValue) || /^stratus:\/\//i.test(imageValue)) {
        return imageValue;
      }

      const match = String(imageValue).match(DATA_URL_RE);
      if (!match) {
        return imageValue;
      }

      const catalystApp = typeof getCatalystApp === "function" ? getCatalystApp() : null;
      if (!catalystApp) {
        throw new AppError(
          "Catalyst Stratus storage requested, but Catalyst runtime context is unavailable.",
          503,
          "STRATUS_NOT_CONFIGURED"
        );
      }

      const mimeType = match[1].toLowerCase();
      const ext = mimeType.split("/")[1] === "jpeg" ? "jpg" : mimeType.split("/")[1];
      const buffer = Buffer.from(match[2], "base64");
      const key = `items/${itemId}/${randomUUID()}.${ext}`;

      const bucket = catalystApp.stratus().bucket(stratusBucket);
      await bucket.putObject({
        key,
        file: buffer,
        options: {
          type: mimeType,
          overwrite: true
        }
      });

      return `stratus://${stratusBucket}/${key}`;
    }

    throw new Error(`Unsupported MEDIA_STORAGE_ADAPTER: ${adapter}`);
  }

  async function resolveItemImageUrl(storedValue, expirySeconds = 300) {
    if (!storedValue) return null;
    if (!/^stratus:\/\//i.test(storedValue)) {
      return storedValue;
    }

    const catalystApp = typeof getCatalystApp === "function" ? getCatalystApp() : null;
    if (!catalystApp) {
      return storedValue;
    }

    const withoutScheme = storedValue.slice("stratus://".length);
    const slashIdx = withoutScheme.indexOf("/");
    if (slashIdx <= 0) return storedValue;

    const bucketName = withoutScheme.slice(0, slashIdx);
    const key = withoutScheme.slice(slashIdx + 1);
    const bucket = catalystApp.stratus().bucket(bucketName);
    const signed = await bucket.generatePreSignedUrl(key, "GET", {
      expiryIn: expirySeconds
    });
    return signed?.signature || storedValue;
  }

  return {
    adapter,
    persistItemImage,
    resolveItemImageUrl
  };
}
