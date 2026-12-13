import { load, type Store } from "@tauri-apps/plugin-store";

import type { PersistedSettings } from "@/stores/settingsStore";
import { isTauri } from "./bridge";

const SETTINGS_KEY = "video-screenshot.settings.v1";
const STORE_FILE = "settings.json";

let storePromise: Promise<Store> | null = null;

function getStore(): Promise<Store> {
  storePromise ??= load(STORE_FILE, { autoSave: false, defaults: {} });
  return storePromise;
}

export async function loadPersistedSettings(): Promise<PersistedSettings | null> {
  if (!isTauri) {
    try {
      const raw = window.localStorage.getItem(SETTINGS_KEY);
      return raw ? (JSON.parse(raw) as PersistedSettings) : null;
    } catch {
      return null;
    }
  }

  try {
    const store = await getStore();
    return (await store.get<PersistedSettings>(SETTINGS_KEY)) ?? null;
  } catch (error) {
    console.warn("Could not read persisted settings", error);
    return null;
  }
}

export async function savePersistedSettings(value: PersistedSettings): Promise<void> {
  if (!isTauri) {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(value));
    } catch {
      // Storage can be unavailable in private modes; settings stay in memory.
    }
    return;
  }

  try {
    const store = await getStore();
    await store.set(SETTINGS_KEY, value);
    await store.save();
  } catch (error) {
    console.warn("Could not persist settings", error);
  }
}
