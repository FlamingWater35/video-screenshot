#!/usr/bin/env node
/**
 * Writes a release version into the places Tauri, npm and Cargo read.
 *
 *   node scripts/set-version.mjs 1.0.1
 *
 * Used by the release workflow; run it by hand before manual releases.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const version = process.argv[2];

if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error("usage: node scripts/set-version.mjs <major.minor.patch>");
  process.exit(1);
}

const root = resolve(import.meta.dirname, "..");

function patchJson(file) {
  const path = resolve(root, file);
  const text = readFileSync(path, "utf8");
  // Edit the first `"version"` key textually so the file keeps its formatting.
  const pattern = /("version":\s*")[^"]+(")/;
  if (!pattern.test(text)) {
    throw new Error(`no version field found in ${file}`);
  }
  writeFileSync(path, text.replace(pattern, `$1${version}$2`));
  console.log(`${file} -> ${version}`);
}

function patchCargo(file) {
  const path = resolve(root, file);
  const text = readFileSync(path, "utf8");
  const pattern = /^version = "[^"]+"$/m;
  if (!pattern.test(text)) {
    throw new Error(`no package version line found in ${file}`);
  }
  const next = text.replace(pattern, `version = "${version}"`);
  writeFileSync(path, next);
  console.log(`${file} -> ${version}`);
}

function patchCargoLock(file) {
  const path = resolve(root, file);
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return; // crates have not been resolved yet
  }
  // Only the workspace package entry, not arbitrary dependency versions.
  const pattern = /(name = "video-screenshot"\r?\nversion = ")[^"]+(")/;
  if (!pattern.test(text)) {
    throw new Error(`no workspace package entry found in ${file}`);
  }
  writeFileSync(path, text.replace(pattern, `$1${version}$2`));
  console.log(`${file} -> ${version}`);
}

function patchNpmLock(file) {
  const path = resolve(root, file);
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return; // dependencies have not been installed yet
  }
  let next = text.replace(/^(\s*"version":\s*")[^"]+(")/m, `$1${version}$2`);
  next = next.replace(
    /("packages":\s*\{\s*"":\s*\{\s*"name":\s*"[^"]+",\s*"version":\s*")[^"]+(")/,
    `$1${version}$2`,
  );
  if (next === text) {
    throw new Error(`no root package version found in ${file}`);
  }
  writeFileSync(path, next);
  console.log(`${file} -> ${version}`);
}

patchJson("package.json");
patchJson("src-tauri/tauri.conf.json");
patchCargo("src-tauri/Cargo.toml");
patchCargoLock("src-tauri/Cargo.lock");
patchNpmLock("package-lock.json");
