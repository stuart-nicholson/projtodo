// Shared safe DOM, version metadata, timezone & yyyy.mm.dd date helpers

export const APP_VERSION = 'v0.5.2';
export const SW_CACHE_VERSION = 'projtodo-v7';
export const DEFAULT_TIME_ZONE = 'America/Los_Angeles'; // PST / PDT

export const TIME_ZONE_OPTIONS = [
  { value: 'America/Los_Angeles', label: 'Pacific Time — PST/PDT (America/Los_Angeles)' },
  { value: 'America/Vancouver', label: 'Pacific Canada — PST/PDT (America/Vancouver)' },
  { value: 'America/Denver', label: 'Mountain Time — MST/MDT (America/Denver)' },
  { value: 'America/Chicago', label: 'Central Time — CST/CDT (America/Chicago)' },
  { value: 'America/New_York', label: 'Eastern Time — EST/EDT (America/New_York)' },
  { value: 'America/Toronto', label: 'Eastern Canada — EST/EDT (America/Toronto)' },
  { value: 'UTC', label: 'UTC' },
  { value: 'Europe/London', label: 'London — GMT/BST (Europe/London)' },
  { value: 'Europe/Paris', label: 'Central Europe — CET/CEST (Europe/Paris)' },
  { value: 'Asia/Tokyo', label: 'Japan — JST (Asia/Tokyo)' },
  { value: 'Australia/Sydney', label: 'Sydney — AEST/AEDT (Australia/Sydney)' }
];

export function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Extracts { year, month, day, hour, minute, weekday, tzShort } for a given epoch ms in `timeZone`.
 */
export function getZonedParts(ms, timeZone = DEFAULT_TIME_ZONE) {
  const tz = timeZone || DEFAULT_TIME_ZONE;
  const d = new Date(ms);
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
      timeZoneName: 'short'
    });
    const map = {};
    for (const part of fmt.formatToParts(d)) {
      map[part.type] = part.value;
    }
    const hour = Number(map.hour) === 24 ? 0 : Number(map.hour);
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour,
      minute: Number(map.minute),
      weekday: map.weekday || '',
      tzShort: map.timeZoneName || ''
    };
  } catch {
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      weekday: '',
      tzShort: ''
    };
  }
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Normalizes any date input (YYYY.MM.DD, YYYY-MM-DD, ISO string, Date, or corrupted Sheets
 * "Fri Jun 12" string missing a year) into { year, month, day } or null.
 */
export function parseDateYmd(val, refNowMs = Date.now(), timeZone = DEFAULT_TIME_ZONE) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const p = getZonedParts(val, timeZone);
    return { year: p.year, month: p.month, day: p.day };
  }
  const s = String(val).trim();
  if (!s) return null;

  // Match YYYY-MM-DD or YYYY.MM.DD or YYYY/MM/DD (optionally followed by time)
  const ymd = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:$|T|\s)/);
  if (ymd) {
    // If full ISO timestamp with time/zone (e.g., 2026-06-12T23:30:00Z), convert in target timeZone
    if (/T\d{2}:\d{2}/.test(s)) {
      const ms = Date.parse(s);
      if (Number.isFinite(ms)) {
        const p = getZonedParts(ms, timeZone);
        return { year: p.year, month: p.month, day: p.day };
      }
    }
    return { year: Number(ymd[1]), month: Number(ymd[2]), day: Number(ymd[3]) };
  }

  // Repair truncated JS Date strings like "Fri Jun 12" (caused by Sheets Date.toString().slice(0,10))
  const shortMonths = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const trunc = s.match(/^(?:[A-Za-z]{3}\s+)?([A-Za-z]{3})\s+(\d{1,2})(?:\s+(\d{4}))?/);
  if (trunc && shortMonths[trunc[1].toLowerCase()]) {
    const refParts = getZonedParts(refNowMs, timeZone);
    return {
      year: trunc[3] ? Number(trunc[3]) : refParts.year,
      month: shortMonths[trunc[1].toLowerCase()],
      day: Number(trunc[2])
    };
  }

  // Fallback standard Date.parse
  const ms = Date.parse(s);
  if (Number.isFinite(ms)) {
    const p = getZonedParts(ms, timeZone);
    return { year: p.year, month: p.month, day: p.day };
  }
  return null;
}

/**
 * Formats a date or timestamp in canonical user-facing `yyyy.mm.dd` format.
 */
export function formatYmdDot(val, timeZone = DEFAULT_TIME_ZONE, refNowMs = Date.now()) {
  const parts = parseDateYmd(val, refNowMs, timeZone);
  if (!parts) return '';
  return `${parts.year}.${pad2(parts.month)}.${pad2(parts.day)}`;
}

/**
 * Formats a date in HTML <input type="date"> `YYYY-MM-DD` format.
 */
export function formatYmdDash(val, timeZone = DEFAULT_TIME_ZONE, refNowMs = Date.now()) {
  const parts = parseDateYmd(val, refNowMs, timeZone);
  if (!parts) return '';
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * Exact whole-day calendar difference: targetDate - refDate (in `timeZone`).
 * Returns 0 if same calendar day, >0 if future, <0 if overdue.
 */
export function calendarDaysDiff(targetVal, refNowMs, timeZone = DEFAULT_TIME_ZONE) {
  const t = parseDateYmd(targetVal, refNowMs, timeZone);
  if (!t) return null;
  const r = getZonedParts(refNowMs, timeZone);
  const tUtc = Date.UTC(t.year, t.month - 1, t.day);
  const rUtc = Date.UTC(r.year, r.month - 1, r.day);
  return Math.round((tUtc - rUtc) / 86400000);
}

export function formatZonedTime(ms, timeZone = DEFAULT_TIME_ZONE) {
  const d = new Date(ms);
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }).format(d);
  } catch {
    return d.toLocaleTimeString();
  }
}

export function formatZonedHeaderDate(ms, timeZone = DEFAULT_TIME_ZONE) {
  const p = getZonedParts(ms, timeZone);
  return `${p.weekday}, ${p.year}.${pad2(p.month)}.${pad2(p.day)}${p.tzShort ? ' · ' + p.tzShort : ''}`;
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

export function formatShortDate(val, refMs, timeZone = DEFAULT_TIME_ZONE) {
  if (!val) return 'No due date';
  const diffDays = calendarDaysDiff(val, refMs, timeZone);
  if (diffDays === null) return String(val);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  if (diffDays < 0) return `${Math.abs(diffDays)}d overdue`;
  if (diffDays <= 14) return `in ${diffDays}d`;
  return formatYmdDot(val, timeZone, refMs);
}
