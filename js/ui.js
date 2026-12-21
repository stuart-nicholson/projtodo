// Shared safe DOM, version metadata & formatting helpers

export const APP_VERSION = 'v0.5.1';
export const SW_CACHE_VERSION = 'projtodo-v6';

export function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function subtractMinutesFromHHMM(hhmm, mins) {
  if (!hhmm || !mins) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const total = (h * 60 + m - mins + 1440) % 1440;
  const rh = String(Math.floor(total / 60)).padStart(2, '0');
  const rm = String(total % 60).padStart(2, '0');
  return `${rh}:${rm}`;
}

export function formatDuration(mins) {
  if (!mins || mins <= 0) return '0m';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function formatShortDate(iso, refMs) {
  if (!iso) return 'No due date';
  const dMs = Date.parse(iso);
  if (!Number.isFinite(dMs)) return iso;
  const diffDays = Math.round((dMs - refMs) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  if (diffDays < 0) return `${Math.abs(diffDays)}d overdue`;
  if (diffDays <= 14) return `in ${diffDays}d`;
  return iso.slice(0, 10);
}
