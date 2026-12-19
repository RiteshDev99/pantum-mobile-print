import { useSyncExternalStore } from 'react';
import { File, Paths } from 'expo-file-system';

/**
 * One print job, saved only on this phone (app storage, print-history.json).
 * No document names or contents are kept, only counts and time.
 */
export interface PrintRecord {
  id: string;
  /** Pages sent to the printer. */
  pages: number;
  /** Pages the user asked for. */
  requested: number;
  /** When the job was sent, in ms since epoch. */
  at: number;
}

const MAX_RECORDS = 300;

let records: PrintRecord[] = [];
const listeners = new Set<() => void>();

function historyFile(): File | null {
  try {
    return new File(Paths.document, 'print-history.json');
  } catch {
    return null;
  }
}

(function load() {
  try {
    const file = historyFile();
    if (file?.exists) {
      const parsed = JSON.parse(file.textSync());
      // Older saves had document names; keep only the counts.
      if (Array.isArray(parsed)) {
        records = parsed.map(({ id, pages, requested, at }: PrintRecord) => ({ id, pages, requested, at }));
      }
    }
  } catch {
    records = [];
  }
})();

function save() {
  try {
    const file = historyFile();
    if (file) {
      if (!file.exists) file.create();
      file.write(JSON.stringify(records));
    }
  } catch {
    // Keep working in memory if saving fails.
  }
}

/** Adds a finished (or partly finished) print job to the history. */
export function recordPrint(pages: number, requested: number) {
  if (pages <= 0) return;
  const at = Date.now();
  records = [{ id: `${at}-${Math.random().toString(36).slice(2, 7)}`, pages, requested, at }, ...records].slice(
    0,
    MAX_RECORDS,
  );
  listeners.forEach((l) => l());
  save();
}

export function clearPrintHistory() {
  records = [];
  listeners.forEach((l) => l());
  save();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getRecords = () => records;

export function usePrintHistory(): PrintRecord[] {
  return useSyncExternalStore(subscribe, getRecords, getRecords);
}

export interface PrintStats {
  totalPages: number;
  totalJobs: number;
  todayPages: number;
  weekPages: number;
  /** Pages per day for the last 7 days, oldest first. */
  last7Days: { label: string; pages: number; isToday: boolean }[];
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function computeStats(list: PrintRecord[], now: number): PrintStats {
  const today = startOfDay(now);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (6 - i));
    return { start: d.getTime(), label: DAY_LABELS[d.getDay()], pages: 0, isToday: i === 6 };
  });
  let totalPages = 0;
  for (const r of list) {
    totalPages += r.pages;
    const day = startOfDay(r.at);
    const slot = days.find((d) => d.start === day);
    if (slot) slot.pages += r.pages;
  }
  return {
    totalPages,
    totalJobs: list.length,
    todayPages: days[6].pages,
    weekPages: days.reduce((sum, d) => sum + d.pages, 0),
    last7Days: days.map(({ label, pages, isToday }) => ({ label, pages, isToday })),
  };
}
