// Chronological Journal Tag Scraper / Router + Quick Capture Micro-Syntax Parser

import { computeTextDiffMagnitude } from './scoring.js';
import { DEFAULT_TIME_ZONE, formatYmdDot } from './ui.js';
import { recordMutation } from './undo.js';

function simpleHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'blk_' + (h >>> 0).toString(36);
}

/**
 * Parses Quick Capture micro-syntax:
 *   "Print lid v2 #3d-enclosure 10m @async:180m !high"
 *   "low yogurt"
 *   "/new Greenhouse Sensor #hardware"
 */
export function parseQuickCapture(rawInput, state) {
  const text = rawInput.trim();
  if (!text) return { kind: 'empty', text: '' };

  // 1. New project command: /new <Title> [#category]
  if (/^\/new\s+/i.test(text)) {
    const rest = text.replace(/^\/new\s+/i, '');
    const tags = [...rest.matchAll(/#([\w-]+)/g)].map((m) => m[1].toLowerCase());
    const cleanTitle = rest.replace(/#[\w-]+/g, '').trim();
    return { kind: 'new_project', title: cleanTitle || 'Untitled Project', tags };
  }

  // 2. Low pantry item: "low milk" or "need yogurt"
  const lowMatch = text.match(/^(?:low|need|out of)\s+(.+)$/i);
  if (lowMatch) {
    const itemName = lowMatch[1].trim();
    const existing = state.pantryItems.find(
      (p) => p.name.toLowerCase() === itemName.toLowerCase()
    );
    return { kind: 'pantry_low', itemName, existing };
  }

  // 2b. Quick Nag: "nag Send TY note"
  const nagMatch = text.match(/^nag\s+(.+)$/i);
  if (nagMatch) {
    return { kind: 'nag', title: nagMatch[1].trim() };
  }

  // 2c. Quick Friend: "friend Taylor every 45d"
  const friendMatch = text.match(/^friend\s+(.+)$/i);
  if (friendMatch) {
    const rest = friendMatch[1].trim();
    const cadMatch = rest.match(/\bevery\s+(\d+)\s*d(?:ays?)?\b/i);
    const targetCadenceDays = cadMatch ? Number(cadMatch[1]) : 60;
    const name = rest.replace(/\bevery\s+\d+\s*d(?:ays?)?\b/gi, '').trim();
    return { kind: 'friend', name: name || 'New Friend', targetCadenceDays };
  }

  // 2d. Quick Periodic: "periodic Pay HOA every 30d lead 5d"
  const perMatch = text.match(/^periodic\s+(.+)$/i);
  if (perMatch) {
    const rest = perMatch[1].trim();
    const cadMatch = rest.match(/\bevery\s+(\d+)\s*d(?:ays?)?\b/i);
    const leadMatch = rest.match(/\blead\s+(\d+)\s*d(?:ays?)?\b/i);
    const cadenceDays = cadMatch ? Number(cadMatch[1]) : 30;
    const leadWindowDays = leadMatch ? Number(leadMatch[1]) : 3;
    const title = rest
      .replace(/\bevery\s+\d+\s*d(?:ays?)?\b/gi, '')
      .replace(/\blead\s+\d+\s*d(?:ays?)?\b/gi, '')
      .trim();
    return { kind: 'periodic', title: title || 'Periodic Task', cadenceDays, leadWindowDays };
  }

  // 3. Extract tags, duration, parallel/async flags, priority
  const tags = [...text.matchAll(/#([\w-]+)/g)].map((m) => m[1].toLowerCase());

  let activeMin = 15;
  const durMatch = text.match(/\b(\d+)\s*m(?:in)?\b/i);
  if (durMatch) activeMin = Number(durMatch[1]);

  let executionMode = 'focused';
  let passiveMin = 0;
  const asyncMatch = text.match(/@async(?::(\d+)m?)?/i);
  if (asyncMatch) {
    executionMode = 'async_trigger';
    passiveMin = asyncMatch[1] ? Number(asyncMatch[1]) : 120;
  } else if (/@parallel\b/i.test(text)) {
    executionMode = 'parallel_human';
  }

  let priority = 0.5;
  if (/!crit(?:ical)?|!1\b/i.test(text)) priority = 0.95;
  else if (/!high|!2\b/i.test(text)) priority = 0.8;
  else if (/!low|!4\b/i.test(text)) priority = 0.25;

  const cleanText = text
    .replace(/#[\w-]+/g, '')
    .replace(/@async(?::\d+m?)?/gi, '')
    .replace(/@parallel\b/gi, '')
    .replace(/!(?:crit(?:ical)?|high|low|[1-4])\b/gi, '')
    .replace(/\b\d+\s*m(?:in)?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // Resolve target project by matching tag
  let matchedProject = null;
  for (const tag of tags) {
    const found = state.projects.find(
      (p) => p.primaryTag?.toLowerCase() === tag || (p.tags || []).map((t) => t.toLowerCase()).includes(tag)
    );
    if (found) {
      matchedProject = found;
      break;
    }
  }

  const targetTab = tags.includes('research')
    ? 'Research'
    : tags.includes('milestone') || durMatch || asyncMatch
    ? 'Milestones'
    : 'Log';

  return {
    kind: matchedProject ? 'project_item' : tags.length > 0 ? 'idea_bin' : 'inbox_note',
    cleanText: cleanText || text,
    rawText: text,
    tags,
    activeMin,
    passiveMin,
    executionMode,
    priority,
    matchedProject,
    targetTab
  };
}

/**
 * Segments a chronological Journal Doc into blocks:
 * - Heading-delimited sections (## Heading ... until next ## / # heading)
 * - Standalone paragraphs
 */
export function parseJournalBlocks(journalText) {
  const lines = journalText.split(/\r?\n/);
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    // Date divider headings like "### 2026-06-12" stay as structural headers, not routed blocks
    if (/^###\s+\d{4}[-.]\d{2}[-.]\d{2}/.test(line.trim())) {
      blocks.push({ type: 'date_header', startLine: i, endLine: i, raw: line, tags: [], alreadyRouted: true });
      i++;
      continue;
    }

    // Heading-delimited section (## ...)
    if (/^#{1,2}\s+/.test(line.trim())) {
      const start = i;
      i++;
      while (i < lines.length && !/^#{1,3}\s+/.test(lines[i].trim())) {
        i++;
      }
      // Trim trailing blank lines from section
      let end = i - 1;
      while (end > start && !lines[end].trim()) end--;
      const raw = lines.slice(start, end + 1).join('\n');
      const tags = [...raw.matchAll(/#([\w-]+)/g)].map((m) => m[1].toLowerCase());
      const alreadyRouted = /✓\s*\[→/.test(raw);
      blocks.push({ type: 'section', startLine: start, endLine: end, raw, tags, alreadyRouted });
      continue;
    }

    // Standalone paragraph (contiguous non-blank, non-heading lines)
    const start = i;
    i++;
    while (i < lines.length && lines[i].trim() && !/^#{1,3}\s+/.test(lines[i].trim())) {
      i++;
    }
    const end = i - 1;
    const raw = lines.slice(start, end + 1).join('\n');
    const tags = [...raw.matchAll(/#([\w-]+)/g)].map((m) => m[1].toLowerCase());
    const alreadyRouted = /✓\s*\[→/.test(raw);
    blocks.push({ type: 'paragraph', startLine: start, endLine: end, raw, tags, alreadyRouted });
  }

  return blocks;
}

/**
 * Runs the idempotent Journal Tag Scraper / Router across `state.journalText`.
 * Supports mode = 'stamp' (non-destructive Stamp & Link) or 'archive' (move to Archived tab).
 */
export function runJournalRouter(state, { mode = 'stamp', refDateIso } = {}) {
  const prevJournal = state.journalText;
  const blocks = parseJournalBlocks(prevJournal);
  const routedHashSet = new Set((state.routedBlocks || []).map((r) => r.hash));
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const dateStamp = formatYmdDot(refDateIso || Date.now(), tz);
  const actorName = state.settings?.userProfile?.displayName || 'Me';

  const summary = {
    routedToProjects: [],
    routedToBins: [],
    skippedAlreadyRouted: 0,
    untaggedCount: 0
  };

  const lines = prevJournal.split(/\r?\n/);
  const linesToRemove = new Set();
  const archivedSnippets = [];

  for (const blk of blocks) {
    if (blk.type === 'date_header') continue;
    if (blk.tags.length === 0) {
      summary.untaggedCount++;
      continue;
    }

    const cleanBody = blk.raw.replace(/\s*✓\s*\[→[^\]]+\]/g, '').trim();
    const hash = simpleHash(cleanBody);

    if (blk.alreadyRouted || routedHashSet.has(hash)) {
      summary.skippedAlreadyRouted++;
      continue;
    }

    // Find matching Project Doc
    let targetProject = null;
    for (const tag of blk.tags) {
      const found = state.projects.find(
        (p) => p.primaryTag?.toLowerCase() === tag || (p.tags || []).map((t) => t.toLowerCase()).includes(tag)
      );
      if (found) {
        targetProject = found;
        break;
      }
    }

    if (targetProject) {
      const targetTab = blk.tags.includes('research')
        ? 'Research'
        : /^\s*[-*]?\s*(\[\s?\]|☐)/m.test(cleanBody)
        ? 'Milestones'
        : 'Log';

      const oldTabText = targetProject.tabs[targetTab] || '';
      const fromLabel = targetProject.hubId && targetProject.hubId !== 'personal'
        ? `${dateStamp} (from ${actorName}'s Journal)`
        : `${dateStamp} (from Journal)`;
      const entry = `\n\n--- ${fromLabel} ---\n${cleanBody}`;
      const newTabText = (oldTabText + entry).trim();
      const diff = computeTextDiffMagnitude(oldTabText, newTabText);

      targetProject.tabs[targetTab] = newTabText;
      recordMutation(state, {
        entityType: 'project',
        entityId: targetProject.id,
        projectId: targetProject.id,
        field: `tab:${targetTab}`,
        oldVal: oldTabText,
        newVal: newTabText,
        changeWeight: Math.max(0.8, diff.weight),
        label: `Routed journal block → ${targetProject.title} (${targetTab})`,
        timestamp: refDateIso
      });

      state.routedBlocks.push({
        hash,
        source: 'Journal_Inbox.gdoc',
        targetProjectId: targetProject.id,
        targetTitle: targetProject.title,
        targetTab,
        routedAt: refDateIso || new Date().toISOString()
      });

      if (mode === 'stamp') {
        lines[blk.endLine] = `${lines[blk.endLine]}  ✓ [→ ${targetProject.title} · ${targetTab}]`;
      } else {
        for (let ln = blk.startLine; ln <= blk.endLine; ln++) linesToRemove.add(ln);
        archivedSnippets.push(`[${dateStamp} → ${targetProject.title}] ${cleanBody}`);
      }

      summary.routedToProjects.push({ project: targetProject.title, tab: targetTab });
    } else {
      // Unknown #tag -> Incubator Idea Bin!
      const primaryNewTag = blk.tags.find((t) => !['research', 'milestone', 'inbox'].includes(t)) || blk.tags[0];
      let bin = state.ideaBins.find((b) => b.tag === primaryNewTag);
      if (!bin) {
        bin = {
          id: `bin_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          tag: primaryNewTag,
          suggestedCategory: 'Personal',
          snippets: []
        };
        state.ideaBins.unshift(bin);
      }
      bin.snippets.push({
        id: hash,
        text: cleanBody,
        capturedAt: refDateIso || new Date().toISOString()
      });

      state.routedBlocks.push({
        hash,
        source: 'Journal_Inbox.gdoc',
        targetProjectId: null,
        targetTitle: `Bin #${primaryNewTag}`,
        targetTab: 'IdeaBin',
        routedAt: refDateIso || new Date().toISOString()
      });

      if (mode === 'stamp') {
        lines[blk.endLine] = `${lines[blk.endLine]}  ✓ [→ Bin #${primaryNewTag}]`;
      } else {
        for (let ln = blk.startLine; ln <= blk.endLine; ln++) linesToRemove.add(ln);
        archivedSnippets.push(`[${dateStamp} → Bin #${primaryNewTag}] ${cleanBody}`);
      }

      summary.routedToBins.push({ tag: primaryNewTag });
    }
  }

  const nextJournal = lines.filter((_, idx) => !linesToRemove.has(idx)).join('\n').replace(/\n{3,}/g, '\n\n');
  if (nextJournal !== prevJournal) {
    state.journalText = nextJournal;
    recordMutation(state, {
      entityType: 'journal',
      entityId: 'journal_inbox',
      field: 'text',
      oldVal: prevJournal,
      newVal: nextJournal,
      changeWeight: 0,
      label: `Journal Router (${mode}): ${summary.routedToProjects.length} to docs, ${summary.routedToBins.length} to bins`,
      timestamp: refDateIso
    });
  }

  if (archivedSnippets.length > 0) {
    state.journalArchive = ((state.journalArchive || '') + '\n\n' + archivedSnippets.join('\n\n')).trim();
  }

  return summary;
}

/**
 * Extracts foreign `>> #tag: note` lines from a Project Doc tab and routes them to the target Project Doc's Log tab.
 */
export function routeCrossDocLines(state, sourceProjectId, tabName, { refDateIso } = {}) {
  const srcProj = state.projects.find((p) => p.id === sourceProjectId);
  if (!srcProj || !srcProj.tabs?.[tabName]) return 0;

  const lines = srcProj.tabs[tabName].split(/\r?\n/);
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const dateStamp = formatYmdDot(refDateIso || Date.now(), tz);
  let routedCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/✓\s*\[→/.test(line)) continue;
    const match = line.match(/^\s*>>\s*#([\w-]+)\s*:?\s*(.+)$/);
    if (!match) continue;
    const tag = match[1].toLowerCase();
    const note = match[2].trim();
    if (!note) continue;

    const target = state.projects.find(
      (p) => p.id !== sourceProjectId && (p.primaryTag?.toLowerCase() === tag || (p.tags || []).map((t) => t.toLowerCase()).includes(tag))
    );
    if (target) {
      const oldLog = target.tabs.Log || '';
      target.tabs.Log = `${oldLog}\n\n--- ${dateStamp} (cross-routed from ${srcProj.title}) ---\n${note}`.trim();
      lines[i] = `${line}  ✓ [→ ${target.title}]`;
      routedCount++;
    }
  }

  if (routedCount > 0) {
    srcProj.tabs[tabName] = lines.join('\n');
  }
  return routedCount;
}
