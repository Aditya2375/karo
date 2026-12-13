#!/usr/bin/env node
/**
 * Build the page. One bundle, no framework, no runtime imports, so index.html
 * also works when it is opened straight from disk (a jury laptop with no server).
 */
import { build } from "esbuild";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

await build({
  entryPoints: ["main.ts"],
  bundle: true,
  format: "iife",
  target: ["es2020"],
  outfile: "app.js",
  sourcemap: false,
  legalComments: "none",
  logLevel: "info",
  banner: { js: `/* Karo ${pkg.version} — built from main.ts. Do not edit by hand. */` },
});
