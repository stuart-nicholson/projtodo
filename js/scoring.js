// Multi-factor Bubble-Up Scoring Engine + Doc Snapshot Diff Magnitude

import { getEffectiveProjectPrefs } from './hubs.js';
import { calendarDaysDiff, DEFAULT_TIME_ZONE, formatYmdDot } from './ui.js';

export const WEIGHT_PRESETS = {
  balanced: { label: 'Balanced', u: 0.30, m: 0.25, a: 0.20, r: 0.25 },
  deadline: { label: 'Deadline Crunch', u: 0.55, m: 0.20, a: 0.10, r: 0.15 },
  momentum: { label: 'Active Momentum', u: 0.15, m: 0.15, a: 0.20, r: 0.50 },
  attention: { label: 'High Attention', u: 0.15, m: 0.20, a: 0.45, r: 0.20 },
  manual: { label: 'Manual Focus Stack', u: 0.0, m: 1.0, a: 0.0, r: 0.0 }
};

export const DEFAULT_CATEGORIES = [
  { id: 'CAT-1', name: 'Hardware', color: '#2563eb', sortOrder: 1 },
  { id: 'CAT-2', name: 'Home', color: '#059669', sortOrder: 2 },
  { id: 'CAT-3', name: 'Work', color: '#7c3aed', sortOrder: 3 },
  { id: 'CAT-4', name: 'Travel', color: '#0891b2', sortOrder: 4 },
  { id: 'CAT-5', name: 'Family', color: '#db2777', sortOrder: 5 },
  { id: 'CAT-6', name: 'Learning', color: '#d97706', sortOrder: 6 },
  { id: 'CAT-7', name: 'Personal', color: '#4f46e5', sortOrder: 7 }
];

export const CATEGORY_COLORS = Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.name, c.color]));

export function getCategoryColor(name, state) {
  if (!name) return '#2563eb';
  const list = state?.categories;
  if (Array.isArray(list) && list.length > 0) {
    const found = list.find((c) => c.name.toLowerCase() === String(name).toLowerCase());
    if (found && found.color) return found.color;
  }
  return CATEGORY_COLORS[name] || tagColor(name);
}

export function getCategoryMap(state) {
  const map = {};
  const list = Array.isArray(state?.categories) && state.categories.length > 0 ? state.categories : DEFAULT_CATEGORIES;
  list
    .slice()
    .sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99))
    .forEach((c) => {
      map[c.name] = c.color || '#2563eb';
    });
  // Include any ad-hoc category names present on existing projects
  for (const p of state?.projects || []) {
    if (p.category && !map[p.category]) {
      map[p.category] = getCategoryColor(p.category, state);
    }
  }
  return map;
}

export function daysBetween(earlierIso, laterMs) {
  const t = typeof earlierIso === 'number' ? earlierIso : Date.parse(earlierIso);
  if (!Number.isFinite(t)) return 365;
  return Math.max(0, (laterMs - t) / 86400000);
}

/**
 * Computes character-level change magnitude between two document snapshots.
 * Fast prefix/suffix trim + token-level symmetric difference for responsive in-browser diffs.
 */
export function computeTextDiffMagnitude(oldText = '', newText = '') {
  if (oldText === newText) return { deltaAbs: 0, docLen: newText.length, weight: 0 };

  let start = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (start < minLen && oldText[start] === newText[start]) start++;

  let oldEnd = oldText.length - 1;
  let newEnd = newText.length - 1;
  while (oldEnd >= start && newEnd >= start && oldText[oldEnd] === newText[newEnd]) {
    oldEnd--;
    newEnd--;
  }

  const deleted = Math.max(0, oldEnd - start + 1);
  const added = Math.max(0, newEnd - start + 1);
  const deltaAbs = added + deleted;
  const docLen = Math.max(newText.length, 1);

  // Hybrid log-absolute + size-normalized magnitude weight
  const relFactor = Math.min(1, deltaAbs / (0.05 * Math.max(docLen, 500)));
  const weight = Number((Math.log(1 + deltaAbs) * (0.4 + 0.6 * relFactor)).toFixed(3));

  return { deltaAbs, docLen, weight };
}

export function getProjectDocChars(project) {
  if (!project.tabs) return 0;
  return Object.values(project.tabs).reduce((sum, txt) => sum + (txt ? txt.length : 0), 0);
}

export function parseChecklistProgressFromTab(milestonesText = '') {
  const lines = milestonesText.split(/\r?\n/);
  let total = 0;
  let checked = 0;
  for (const line of lines) {
    if (/^\s*[-*]?\s*(\[x\]|☑|✓)/i.test(line)) {
      total++;
      checked++;
    } else if (/^\s*[-*]?\s*(\[\s?\]|☐)/i.test(line)) {
      total++;
    }
  }
  return { total, checked };
}

/**
 * Computes all live signals for a project relative to refNowMs.
 */
export function computeProjectMetrics(project, state, refNowMs, presetKey = 'balanced') {
  const weights = WEIGHT_PRESETS[presetKey] || WEIGHT_PRESETS.balanced;
  const tasks = state.tasks.filter((t) => t.projectId === project.id);
  const incompleteTasks = tasks.filter((t) => t.status !== 'done');
  const completedTasks = tasks.filter((t) => t.status === 'done');

  // Combine structured tasks + Milestones tab checkboxes for % complete
  const tabCheck = parseChecklistProgressFromTab(project.tabs?.Milestones || '');
  const totalItems = tasks.length + (tasks.length === 0 ? tabCheck.total : 0);
  const doneItems = completedTasks.length + (tasks.length === 0 ? tabCheck.checked : 0);
  const percentComplete = totalItems > 0 ? Math.round((doneItems / totalItems) * 100) : 0;

  const remainingActiveMin = incompleteTasks.reduce((s, t) => s + (t.activeMin || 15), 0);

  // 1. Size-Weighted Average Age of Changes -> Recency Score R(P)
  const changes = state.changeLog.filter((c) => c.projectId === project.id && !c.revertedAt);
  let weightedAgeSum = 0;
  let weightSum = 0;
  let touches30d = 0;
  let touches365d = 0;
  let lastTouchedMs = Date.parse(project.createdAt) || refNowMs - 30 * 86400000;

  for (const ch of changes) {
    const chMs = Date.parse(ch.timestamp);
    if (!Number.isFinite(chMs)) continue;
    if (chMs > lastTouchedMs) lastTouchedMs = chMs;
    const ageDays = Math.max(0, (refNowMs - chMs) / 86400000);
    if (ageDays <= 30) touches30d++;
    if (ageDays <= 365) touches365d++;
    if (ageDays <= 180) {
      const w = Math.max(0.1, Number(ch.changeWeight) || 0.5);
      weightedAgeSum += w * ageDays;
      weightSum += w;
    }
  }

  const weightedAgeDays = weightSum > 0 ? weightedAgeSum / weightSum : daysBetween(lastTouchedMs, refNowMs);
  const tauR = 7; // 7-day half-life
  const c0 = 4.0; // work mass saturation
  const recency =
    weightSum > 0
      ? Math.exp((-Math.LN2 * weightedAgeDays) / tauR) * (1 - Math.exp(-weightSum / c0))
      : 0.03;

  // 2. Attention Score A(P) from opens & dwell
  const attnEvents = state.attentionLog.filter((a) => a.projectId === project.id);
  const tauA = 14;
  let attnMass = 0;
  for (const ev of attnEvents) {
    const ageDays = daysBetween(ev.openedAt, refNowMs);
    const val = 1 + Math.min(3, (ev.dwellSec || 10) / 60);
    attnMass += val * Math.exp((-Math.LN2 * ageDays) / tauA);
  }
  const attention = 1 - Math.exp(-attnMass / 6.0);

  // 3. Slack-Aware Due Date Urgency U(P)
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const candidateDates = [];
  if (project.dueAt) candidateDates.push(project.dueAt);
  for (const t of incompleteTasks) {
    if (t.dueAt) candidateDates.push(t.dueAt);
  }
  let urgency = 0.05;
  let earliestDueIso = null;
  let daysUntilDue = null;

  if (candidateDates.length > 0) {
    const scored = candidateDates
      .map((val) => ({ val, diff: calendarDaysDiff(val, refNowMs, tz) }))
      .filter((x) => x.diff !== null)
      .sort((a, b) => a.diff - b.diff);

    if (scored.length > 0) {
      earliestDueIso = formatYmdDot(scored[0].val, tz, refNowMs);
      const rawDays = scored[0].diff;
      daysUntilDue = rawDays;
      const effortDays = remainingActiveMin / 120;
      const slackDays = rawDays - effortDays;
      if (slackDays <= 0) {
        urgency = 1.0;
      } else {
        urgency = Math.min(0.98, Math.max(0.05, 1 / (1 + Math.pow(slackDays / 5.5, 1.45))));
      }
    }
  }

  // 4. Manual Priority M(P) — uses per-user overlay so shared projects keep independent order per user
  const prefs = getEffectiveProjectPrefs(project, state);
  const manual = Math.min(1, Math.max(0, prefs.priority + prefs.manualBoost));

  // Composite Score
  const score = Math.min(
    1,
    Math.max(0, weights.u * urgency + weights.m * manual + weights.a * attention + weights.r * recency)
  );

  const docChars = getProjectDocChars(project);
  const daysSinceTouch = daysBetween(lastTouchedMs, refNowMs);

  return {
    score,
    urgency,
    manual,
    attention,
    recency,
    weightedAgeDays: Number(weightedAgeDays.toFixed(1)),
    daysSinceTouch: Number(daysSinceTouch.toFixed(1)),
    lastTouchedIso: new Date(lastTouchedMs).toISOString(),
    percentComplete,
    totalItems,
    doneItems,
    remainingActiveMin,
    touches30d,
    touches365d,
    docChars,
    earliestDueIso,
    daysUntilDue: daysUntilDue !== null ? Number(daysUntilDue.toFixed(1)) : null
  };
}

/**
 * Maps a [0, 1] heat value to an accessible rich color for treemap tiles.
 */
export function heatColor(val, mode = 'warm') {
  const t = Math.max(0, Math.min(1, val));
  if (mode === 'progress') {
    // Slate-blue -> teal -> emerald
    const hue = 215 - t * 62;
    const sat = 45 + t * 28;
    const light = 32 + t * 8;
    return `hsl(${hue.toFixed(0)} ${sat.toFixed(0)}% ${light.toFixed(0)}%)`;
  }
  if (mode === 'urgency') {
    // Cool slate -> amber -> crimson
    const hue = 210 - t * 208;
    const sat = 38 + t * 44;
    const light = 33 + t * 10;
    return `hsl(${hue.toFixed(0)} ${sat.toFixed(0)}% ${light.toFixed(0)}%)`;
  }
  // Momentum / Attention / Priority: deep indigo -> cyan/emerald or purple->rose
  const hue = 225 - t * 75;
  const sat = 42 + t * 36;
  const light = 30 + t * 13;
  return `hsl(${hue.toFixed(0)} ${sat.toFixed(0)}% ${light.toFixed(0)}%)`;
}

export function tagColor(tag = '') {
  let hash = 0;
  for (let i = 0; i < tag.length; i++) hash = (hash * 31 + tag.charCodeAt(i)) | 0;
  const palette = ['#2563eb', '#0891b2', '#059669', '#7c3aed', '#db2777', '#d97706', '#4f46e5', '#0d9488'];
  return palette[Math.abs(hash) % palette.length];
}
