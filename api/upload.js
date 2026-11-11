/**
 * /api/upload — hands the signed-in owner a one-time token so the browser can send an
 * image or video straight to Vercel Blob (files skip this function, so size isn't
 * limited by it). Called by the Blob client in js/vendor/blob-upload.js.
 */
import { handleUpload } from "@vercel/blob/client";
import { requireOwner } from "./_lib/auth.js";
import { guard, HttpError, json, readJson, requireSameSiteJson } from "./_lib/http.js";

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const UPLOAD_PATH_RE = /^media\/[a-z0-9-]{1,60}\.(png|jpg|gif|webp|avif|mp4|webm|mov|m4v)$/;
const CONTENT_TYPES = [
  "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif",
  "video/mp4", "video/webm", "video/quicktime", "video/x-m4v",
];
const MAX_BODY_BYTES = 20_000;

export function POST(request) {
  return guard("upload", async () => {
    requireSameSiteJson(request);
    requireOwner(request);
    const body = await readJson(request, MAX_BODY_BYTES);
    if (!body || body.type !== "blob.generate-client-token") throw new HttpError(400, "Unexpected upload request.");
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        if (!UPLOAD_PATH_RE.test(pathname)) throw new HttpError(422, "That file type can't be uploaded.");
        return { allowedContentTypes: CONTENT_TYPES, maximumSizeInBytes: MAX_UPLOAD_BYTES, addRandomSuffix: true };
      },
    });
    return json(200, result);
  });
}
