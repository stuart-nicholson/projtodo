// Recurrence Calculator (Completion-Anchored & Calendar-Anchored) + Calendar Free-Gap Finder

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Computes the next due date (YYYY-MM-DD) for a periodic task after completion or creation.
 * Supports:
 *  - recurMode = 'after_completion': refNowMs + cadenceDays
 *  - recurMode = 'monthly_day': next occurrence of `dayOfMonth` (1..28/31) strictly after ref date
 *  - recurMode = 'weekly_day': next occurrence of `dayOfWeek` (0=Sun..6=Sat) strictly after ref date
 */
export function computeNextPeriodicDue(pt, refNowMs) {
  const base = new Date(refNowMs);
  base.setHours(12, 0, 0, 0);
  const mode = pt.recurMode || 'after_completion';

  if (mode === 'weekly_day') {
    const targetDow = Number.isInteger(pt.dayOfWeek) ? pt.dayOfWeek : base.getDay();
    let delta = (targetDow - base.getDay() + 7) % 7;
    if (delta === 0) delta = 7;
    const next = new Date(base.getTime() + delta * 86400000);
    return next.toISOString().slice(0, 10);
  }

  if (mode === 'monthly_day') {
    const dom = Math.max(1, Math.min(31, Number(pt.dayOfMonth) || base.getDate()));
    let year = base.getFullYear();
    let month = base.getMonth();
    // Advance to next month if today is already >= dom
    if (base.getDate() >= dom) {
      month += 1;
      if (month > 11) {
        month = 0;
        year += 1;
      }
    }
    const maxDayInMonth = new Date(year, month + 1, 0).getDate();
    const clampedDay = Math.min(dom, maxDayInMonth);
    const next = new Date(year, month, clampedDay, 12, 0, 0);
    return next.toISOString().slice(0, 10);
  }

  // Default: completion-anchored cadenceDays
  const cadence = Math.max(1, Number(pt.cadenceDays) || 7);
  const next = new Date(base.getTime() + cadence * 86400000);
  return next.toISOString().slice(0, 10);
}

export function describePeriodicRule(pt) {
  const mode = pt.recurMode || 'after_completion';
  if (mode === 'weekly_day') {
    const dow = DAY_NAMES[pt.dayOfWeek ?? 2] || 'Tue';
    return `Every ${dow} (calendar)`;
  }
  if (mode === 'monthly_day') {
    const d = pt.dayOfMonth || 1;
    const suf = d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th';
    return `Monthly on ${d}${suf} (calendar)`;
  }
  return `Every ${pt.cadenceDays || 7}d (after done)`;
}

function hhmmToMin(hhmm) {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

function minToHhmm(totalMin) {
  const h = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const m = String(totalMin % 60).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Computes free time gaps across today's scheduled calendarEvents (from current clock through 21:00).
 * Returns [{ startMin, endMin, durationMin, startStr, endStr, beforeEventTitle }]
 */
export function computeCalendarFreeGaps(calendarEvents, refNowMs) {
  const now = new Date(refNowMs);
  const nowMin = Math.max(7 * 60, Math.min(20 * 60, now.getHours() * 60 + now.getMinutes()));
  const dayEndMin = 21 * 60;

  const busy = (calendarEvents || [])
    .map((ev) => ({
      start: hhmmToMin(ev.startTime),
      end: hhmmToMin(ev.endTime),
      title: ev.title
    }))
    .filter((b) => b.start !== null && b.end !== null && b.end > b.start && b.end > nowMin)
    .sort((a, b) => a.start - b.start);

  // Merge overlapping busy intervals
  const merged = [];
  for (const iv of busy) {
    if (merged.length === 0 || iv.start > merged[merged.length - 1].end) {
      merged.push({ ...iv });
    } else if (iv.end > merged[merged.length - 1].end) {
      merged[merged.length - 1].end = iv.end;
      merged[merged.length - 1].title += ' / ' + iv.title;
    }
  }

  const gaps = [];
  let cursor = nowMin;
  for (const iv of merged) {
    if (iv.start > cursor) {
      const dur = iv.start - cursor;
      if (dur >= 5) {
        gaps.push({
          startMin: cursor,
          endMin: iv.start,
          durationMin: dur,
          startStr: minToHhmm(cursor),
          endStr: minToHhmm(iv.start),
          beforeEventTitle: iv.title
        });
      }
    }
    cursor = Math.max(cursor, iv.end);
  }

  if (dayEndMin > cursor && dayEndMin - cursor >= 10) {
    gaps.push({
      startMin: cursor,
      endMin: dayEndMin,
      durationMin: dayEndMin - cursor,
      startStr: minToHhmm(cursor),
      endStr: minToHhmm(dayEndMin),
      beforeEventTitle: 'End of evening'
    });
  }

  return gaps;
}
