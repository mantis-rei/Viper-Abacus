import { createHash } from "node:crypto";

const PLAYER_CODE = /^Bearer ([0-9A-F]{24})$/;
const LEVEL_ID = /^(0|[1-9][0-9]{0,2})$/;
export const MAX_SAVE_BYTES = 4096;

export function playerKey(authorization) {
  const match = PLAYER_CODE.exec(authorization ?? "");
  if (!match) return null;
  return "soroban/v1/" + createHash("sha256").update(match[1]).digest("hex") + ".json";
}

export function validProgress(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length <= 128
    && Object.entries(value).every(([key, moves]) =>
      LEVEL_ID.test(key) && Number(key) < 128 && Number.isInteger(moves) && moves >= 1 && moves <= 9999
    );
}

export async function accessProgress(key, submitted, { read, write }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const stored = await read(key);
    if (stored && !validProgress(stored.progress)) throw new Error("Invalid stored progress");
    if (submitted === null) return stored?.progress ?? null;

    const progress = { ...stored?.progress };
    for (const [id, moves] of Object.entries(submitted)) {
      progress[id] = Math.min(progress[id] ?? moves, moves);
    }
    if (stored && JSON.stringify(stored.progress) === JSON.stringify(progress)) return progress;
    if (await write(key, progress, stored?.etag)) return progress;
  }
  throw new Error("Too many concurrent writes");
}
