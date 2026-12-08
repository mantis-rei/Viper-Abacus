import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { accessProgress, MAX_SAVE_BYTES, playerKey, validProgress } from "../lib/player-progress.js";

const storage = {
  async read(key) {
    const blob = await get(key, { access: "private", useCache: false });
    if (!blob) return null;
    return { progress: await new Response(blob.stream).json(), etag: blob.blob.etag };
  },
  async write(key, progress, etag) {
    try {
      await put(key, JSON.stringify(progress), {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: Boolean(etag),
        ...(etag ? { ifMatch: etag } : {}),
        contentType: "application/json"
      });
      return true;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) return false;
      if (!etag && await storage.read(key)) return false;
      throw error;
    }
  }
};

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const key = playerKey(request.headers.authorization);
  if (!key) return response.status(401).json({ error: "A valid player code is required" });

  let submitted = null;
  if (request.method === "POST") {
    if (Number(request.headers["content-length"]) > MAX_SAVE_BYTES) return response.status(413).json({ error: "Save is too large" });
    try {
      submitted = typeof request.body === "string" ? JSON.parse(request.body) : request.body;
    } catch {
      return response.status(400).json({ error: "Invalid save format" });
    }
    if (!validProgress(submitted)) return response.status(400).json({ error: "Invalid save format" });
  }

  try {
    const progress = await accessProgress(key, submitted, storage);
    if (progress === null) return response.status(404).json({ error: "Player save not found" });
    return response.status(200).json({ progress });
  } catch {
    return response.status(503).json({ error: "Progress storage is temporarily unavailable" });
  }
}
