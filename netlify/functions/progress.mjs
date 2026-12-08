import { getStore } from "@netlify/blobs";
import { accessProgress, MAX_SAVE_BYTES, playerKey, validProgress } from "../../lib/player-progress.js";

function json(body, status, extraHeaders) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", ...extraHeaders }
  });
}

export default async function handler(request) {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405, { Allow: "GET, POST" });
  }

  const key = playerKey(request.headers.get("authorization"));
  if (!key) return json({ error: "A valid player code is required" }, 401);

  let submitted = null;
  if (request.method === "POST") {
    if (Number(request.headers.get("content-length")) > MAX_SAVE_BYTES) return json({ error: "Save is too large" }, 413);
    try {
      const body = await request.text();
      if (body.length > MAX_SAVE_BYTES) return json({ error: "Save is too large" }, 413);
      submitted = JSON.parse(body);
    } catch {
      return json({ error: "Invalid save format" }, 400);
    }
    if (!validProgress(submitted)) return json({ error: "Invalid save format" }, 400);
  }

  try {
    const store = getStore({ name: "viper-abacus-progress", consistency: "strong" });
    const progress = await accessProgress(key, submitted, {
      async read(path) {
        const blob = await store.getWithMetadata(path, { type: "json" });
        return blob ? { progress: blob.data, etag: blob.etag } : null;
      },
      async write(path, record, etag) {
        const options = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
        return (await store.setJSON(path, record, options)).modified;
      }
    });
    if (progress === null) return json({ error: "Player save not found" }, 404);
    return json({ progress }, 200);
  } catch {
    return json({ error: "Progress storage is temporarily unavailable" }, 503);
  }
}
