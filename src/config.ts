import { readFileSync, existsSync } from "node:fs";

/** Minimal .env loader so `npm start` needs no extra tooling. */
export function loadEnv(path = ".env"): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const [, key, raw] = match;
    if (process.env[key] !== undefined) continue;
    process.env[key] = raw.replace(/^["']|["']$/g, "");
  }
}

export interface Profile {
  electricity: { provider: string; account: string; due: number };
}

export function loadProfile(): Profile {
  const file = "data/profile.json";
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Profile;
  return { electricity: { provider: "BESCOM", account: "447100238891", due: 840 } };
}
