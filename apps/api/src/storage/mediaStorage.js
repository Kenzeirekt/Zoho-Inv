import { randomUUID } from "node:crypto";
import { AppError } from "../errors.js";

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i;

/**
 * Storage abstraction separating binary media objects from relational database columns.
 * - `local`: Preserves base64 data URLs / HTTPS URLs directly in development SQLite.
 * - `stratus`: Stores images in Zoho Catalyst Stratus buckets.
 * - `supabase`: Stores images in a private Supabase Storage bucket and returns object keys.
 */
export function createMediaStorage({
  adapter = process.env.MEDIA_STORAGE_ADAPTER || "local",
  stratusBucket = process.env.CATALYST_STRATUS_BUCKET || "stockwise-media",
  getCatalystApp = null,
  supabaseUrl = process.env.SUPABASE_URL || process.env.SUPABASE_PROJECT_URL || "",
  supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || ""
} = {}) {
  async function persistItemImage(imageValue, itemId) {
    if (!imageValue) return null;
    if (adapter === "local") {
      return imageValue;
    }

    if (adapter === "supabase") {
      if (/^https:\/\//i.test(imageValue)) return imageValue;
      const match = String(imageValue).match(DATA_URL_RE);
      if (!match) {
        if (/^supabase-storage:\/\//i.test(imageValue)) return imageValue;
        throw new AppError("Supabase media storage expects an image data URL or an existing storage key.", 400, "INVALID_MEDIA");
      }
      if (!supabaseUrl || !supabaseServiceRoleKey) {
        throw new AppError("Supabase Storage is selected but SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing.", 503, "SUPABASE_STORAGE_NOT_CONFIGURED");
      }
      const mimeType = match[1].toLowerCase().replace("image/jpg", "image/jpeg");
      const ext = mimeType.split("/")[1] === "jpeg" ? "jpg" : mimeType.split("/")[1];
      const key = `items/${encodeURIComponent(itemId)}/${randomUUID()}.${ext}`;
      const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/stockwise-media/${key}`, {
        method: "POST",
        headers: {
          apikey: supabaseServiceRoleKey,
          Authorization: `Bearer ${supabaseServiceRoleKey}`,
          "Content-Type": mimeType,
          "x-upsert": "false"
        },
        body: Buffer.from(match[2], "base64")
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new AppError(`Supabase Storage upload failed (${response.status}): ${detail.slice(0, 300)}`, 502, "SUPABASE_STORAGE_UPLOAD_FAILED");
      }
      return `supabase-storage://stockwise-media/${key}`;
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

  async function persistInvoiceImage(imageValue, invoiceIntakeId) {
    if (!imageValue) return null;
    if (adapter === "local") return imageValue;
    if (adapter === "supabase") {
      if (/^https:\/\//i.test(imageValue)) return imageValue;
      const match=String(imageValue).match(DATA_URL_RE);
      if(!match) {
        if(/^supabase-storage:\/\//i.test(imageValue))return imageValue;
        throw new AppError("Invoice bill storage expects an image data URL or existing storage key.",400,"INVALID_MEDIA");
      }
      if(!supabaseUrl||!supabaseServiceRoleKey)throw new AppError("Supabase Storage is not configured.",503,"SUPABASE_STORAGE_NOT_CONFIGURED");
      const mimeType=match[1].toLowerCase().replace("image/jpg","image/jpeg");
      const ext=mimeType.split("/")[1]==="jpeg"?"jpg":mimeType.split("/")[1];
      const key=`invoice-intakes/${encodeURIComponent(invoiceIntakeId)}/${randomUUID()}.${ext}`;
      const response=await fetch(`${supabaseUrl.replace(/\/$/,"")}/storage/v1/object/stockwise-invoices/${key}`,{
        method:"POST",headers:{apikey:supabaseServiceRoleKey,Authorization:`Bearer ${supabaseServiceRoleKey}`,"Content-Type":mimeType,"x-upsert":"false"},
        body:Buffer.from(match[2],"base64")
      });
      if(!response.ok){const detail=await response.text().catch(()=>"");throw new AppError(`Supabase invoice image upload failed (${response.status}): ${detail.slice(0,300)}`,502,"SUPABASE_STORAGE_UPLOAD_FAILED");}
      return `supabase-storage://stockwise-invoices/${key}`;
    }
    if(adapter==="stratus") return persistItemImage(imageValue,`invoice-intakes/${invoiceIntakeId}`);
    throw new Error(`Unsupported MEDIA_STORAGE_ADAPTER: ${adapter}`);
  }

  async function resolveItemImageUrl(storedValue, expirySeconds = 300) {
    if (!storedValue) return null;
    if (/^supabase-storage:\/\//i.test(storedValue)) {
      if (!supabaseUrl || !supabaseServiceRoleKey) {
        throw new AppError("Supabase Storage signing is not configured.", 503, "SUPABASE_STORAGE_NOT_CONFIGURED");
      }
      const withoutScheme = storedValue.slice("supabase-storage://".length);
      const slashIdx = withoutScheme.indexOf("/");
      if (slashIdx <= 0) return null;
      const bucketName = withoutScheme.slice(0, slashIdx);
      const key = withoutScheme.slice(slashIdx + 1);
      const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/sign/${bucketName}/${key}`, {
        method: "POST",
        headers: {
          apikey: supabaseServiceRoleKey,
          Authorization: `Bearer ${supabaseServiceRoleKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ expiresIn: expirySeconds })
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new AppError(`Supabase Storage signing failed (${response.status}): ${detail.slice(0, 300)}`, 502, "SUPABASE_STORAGE_SIGN_FAILED");
      }
      const payload = await response.json();
      const signedPath = payload.signedURL || payload.signedUrl;
      if (!signedPath) throw new AppError("Supabase Storage did not return a signed URL.", 502, "SUPABASE_STORAGE_SIGN_FAILED");
      return signedPath.startsWith("http") ? signedPath : `${supabaseUrl.replace(/\/$/, "")}/storage/v1${signedPath.startsWith("/") ? "" : "/"}${signedPath}`;
    }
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
    persistInvoiceImage,
    resolveItemImageUrl
  };
}
