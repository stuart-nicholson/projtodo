// Local-First IndexedDB Persistence + Portable JSON/CSV Export

import { DEFAULT_TIME_ZONE, formatYmdDot } from './ui.js';

const DB_NAME = 'projtodo_prototype_db';
const DB_VERSION = 1;
const STORE_NAME = 'state_store';
const STATE_KEY = 'workspace_v1';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadState() {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(STATE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('IndexedDB unavailable, falling back to localStorage', err);
    const raw = localStorage.getItem(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  }
}

export async function saveState(state) {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(state, STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB write failed, using localStorage', err);
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  }
}

export async function clearState() {
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    localStorage.removeItem(STATE_KEY);
  }
}

export function exportAsPortableJson(state) {
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ProjTodo_Portable_${formatYmdDot(Date.now(), tz)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function exportProjectsCsv(state) {
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const headers = ['project_id', 'title', 'category', 'tags', 'status', 'priority', 'due_at', 'lexorank', 'doc_url', 'created_at'];
  const rows = [headers.join(',')];
  for (const p of state.projects) {
    rows.push(
      [
        p.id,
        p.title,
        p.category,
        (p.tags || []).join(';'),
        p.status,
        p.priority,
        p.dueAt ? formatYmdDot(p.dueAt, tz) : '',
        p.lexorank,
        p.docUrl || '',
        p.createdAt
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ProjTodo_Projects_Sheet_${formatYmdDot(Date.now(), tz)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
