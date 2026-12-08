import { createHash } from "node:crypto";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";

const PLAYER_CODE = /^Bearer ([0-9A-F]{24})$/;
const LEVEL_ID = /^(0|[1-9][0-9]{0,2})$/;

function validProgress(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length <= 128
    && Object.entries(value).every(([key, moves]) =>
      LEVEL_ID.test(key) && Number(key) < 128 && Number.isInteger(moves) && moves >= 1 && moves <= 9999
    );
}

async function readProgress(pathname) {
  const result = await get(pathname, { access: "private", useCache: false });
  if (!result) return null;
  const progress = await new Response(result.stream).json();
  if (!validProgress(progress)) throw new Error("Stored progress has an invalid format");
  return { progress, etag: result.blob.etag };
}

async function saveProgress(pathname, submitted) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await readProgress(pathname);
    const progress = { ...current?.progress };
    for (const [id, moves] of Object.entries(submitted)) {
      progress[id] = Math.min(progress[id] ?? moves, moves);
    }
    if (current && JSON.stringify(progress) === JSON.stringify(current.progress)) return progress;

    try {
      await put(pathname, JSON.stringify(progress), {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: Boolean(current),
        ...(current ? { ifMatch: current.etag } : {}),
        contentType: "application/json"
      });
      return progress;
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError) continue;
      if (!current && await readProgress(pathname)) continue;
      throw error;
    }
  }
  throw new Error("Too many concurrent writes");
}

export default async function handler(request, response) {
  response.setHeader("Cache-Control", "private, no-store");
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const match = PLAYER_CODE.exec(request.headers.authorization ?? "");
  if (!match) return response.status(401).json({ error: "A valid player code is required" });

  let submitted;
  if (request.method === "POST") {
    if (Number(request.headers["content-length"]) > 4096) return response.status(413).json({ error: "Save is too large" });
    try {
      submitted = typeof request.body === "string" ? JSON.parse(request.body) : request.body;
    } catch {
      return response.status(400).json({ error: "Invalid save format" });
    }
    if (!validProgress(submitted)) return response.status(400).json({ error: "Invalid save format" });
  }

  const digest = createHash("sha256").update(match[1]).digest("hex");
  const pathname = "soroban/v1/" + digest + ".json";
  try {
    if (request.method === "POST") {
      return response.status(200).json({ progress: await saveProgress(pathname, submitted) });
    }
    const stored = await readProgress(pathname);
    if (!stored) return response.status(404).json({ error: "Player save not found" });
    return response.status(200).json({ progress: stored.progress });
  } catch {
    return response.status(503).json({ error: "Progress storage is temporarily unavailable" });
  }
}
