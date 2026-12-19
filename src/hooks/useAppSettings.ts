import { useSyncExternalStore } from 'react';
import { File, Paths } from 'expo-file-system';
import type { PrintScaleMode } from '../../modules/pantum-usb-host/src';

export interface AppSettings {
  /** Size option picked on the Print screen when a PDF is opened. */
  defaultScale: Extract<PrintScaleMode, 'fit' | 'actual'>;
  /** Whether every page starts selected when a PDF is opened. */
  selectAllPages: boolean;
}

const DEFAULTS: AppSettings = { defaultScale: 'fit', selectAllPages: true };

let settings: AppSettings = DEFAULTS;
const listeners = new Set<() => void>();

function settingsFile(): File | null {
  try {
    return new File(Paths.document, 'settings.json');
  } catch {
    return null;
  }
}

// Load saved settings once, when the app starts.
(function load() {
  try {
    const file = settingsFile();
    if (file?.exists) {
      settings = { ...DEFAULTS, ...JSON.parse(file.textSync()) };
    }
  } catch {
    settings = DEFAULTS;
  }
})();

export function getAppSettings(): AppSettings {
  return settings;
}

export function updateAppSettings(patch: Partial<AppSettings>) {
  settings = { ...settings, ...patch };
  listeners.forEach((l) => l());
  try {
    const file = settingsFile();
    if (file) {
      if (!file.exists) file.create();
      file.write(JSON.stringify(settings));
    }
  } catch {
    // Saving failed: the change still applies until the app is closed.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppSettings(): AppSettings {
  return useSyncExternalStore(subscribe, getAppSettings, getAppSettings);
}
