// Main ProjTodo Application Controller (with Path A Live Google Apps Script Sync)

import { clearState, loadState, saveState } from './db.js';
import {
  buildPairingUrl,
  createRemoteProjectDoc,
  isSyncConfigured,
  parsePairingHash,
  pingGoogleWorkspace,
  pullFromGoogleWorkspace,
  pushStateToGoogleWorkspace,
  runRemoteScraperAndPull,
  syncRemoteGoogleTasks,
  syncRemoteProjectToTasks,
  updateRemoteCalendarDri,
  updateRemoteDocTab
} from './googleSync.js';
import { rankBetween } from './lexorank.js';
import { renderQrSvg } from './qrcode.js';
import { parseQuickCapture, routeCrossDocLines, runJournalRouter } from './router.js';
import { computeNextPeriodicDue } from './schedule.js';
import { computeTextDiffMagnitude, WEIGHT_PRESETS } from './scoring.js';
import { createSeedState, DEMO_REF_ISO } from './seed.js';
import { APP_VERSION, DEFAULT_TIME_ZONE, esc, formatYmdDot, formatZonedHeaderDate, formatZonedTime } from './ui.js';
import {
  recordMutation,
  revertHourlyBatch,
  sealCurrentHourBatch,
  undoLastImmediate
} from './undo.js';
import { renderJournalView } from './views/journal.js';
import { getOrderedProjects, renderProjectsView } from './views/projects.js';
import { renderSyncView } from './views/sync.js';
import { renderTodayView } from './views/today.js';
import { renderTreemapView } from './views/treemap.js';
import { renderProjectWorkbench } from './views/workbench.js';

let state = null;
let currentView = 'today';
let selectedProjectId = null;
let openWorkbenchProjectId = null;
let workbenchOpenedAtMs = null;
let pushDebounceTimer = null;

const syncStatus = {
  busy: false,
  logs: []
};

function getAppTz() {
  return state?.settings?.timeZone || DEFAULT_TIME_ZONE;
}

function logSync(ok, message) {
  syncStatus.logs.unshift({
    ok,
    message,
    time: formatZonedTime(Date.now(), getAppTz())
  });
  if (syncStatus.logs.length > 20) syncStatus.logs.pop();
}

function repairCorruptedDates(st) {
  const tz = st.settings?.timeZone || DEFAULT_TIME_ZONE;
  const refMs = st.settings?.useDemoDate ? Date.parse(st.settings.demoDateIso || DEMO_REF_ISO) : Date.now();
  (st.periodicTasks || []).forEach((pt) => {
    if (pt.nextDueAt) pt.nextDueAt = formatYmdDot(pt.nextDueAt, tz, refMs);
  });
  (st.projects || []).forEach((p) => {
    if (p.dueAt) p.dueAt = formatYmdDot(p.dueAt, tz, refMs);
  });
  (st.tasks || []).forEach((t) => {
    if (t.dueAt) t.dueAt = formatYmdDot(t.dueAt, tz, refMs);
  });
}

function recordTombstone(type, id) {
  state.tombstones = state.tombstones || {};
  state.tombstones[type] = state.tombstones[type] || {};
  state.tombstones[type][id] = new Date().toISOString();
}

function getRefNowMs() {
  return state.settings.useDemoDate ? Date.parse(state.settings.demoDateIso || DEMO_REF_ISO) : Date.now();
}

function getRefIso() {
  return new Date(getRefNowMs()).toISOString();
}

function getRefDateStr() {
  return formatZonedHeaderDate(getRefNowMs(), getAppTz());
}

function toast(msg, actionLabel = null, actionFn = null) {
  const region = document.getElementById('toast-region');
  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (actionLabel && actionFn) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-xs btn-primary';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      actionFn();
      el.remove();
    });
    el.appendChild(btn);
  }
  region.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

function scheduleAutoPush(pushJournal = false) {
  if (!isSyncConfigured(state.settings) || state.settings.autoPush === false) return;
  clearTimeout(pushDebounceTimer);
  pushDebounceTimer = setTimeout(() => {
    ctx.pushGoogleData({ pushJournal, silent: true });
  }, 2500);
}

async function persistAndRender(toastMsg = null, { skipAutoPush = false, pushJournal = false } = {}) {
  state.tombstones = state.tombstones || {};
  await saveState(state);
  renderChrome();
  renderCurrentView();
  if (toastMsg) toast(toastMsg);
  if (!skipAutoPush) scheduleAutoPush(pushJournal);
}

function renderChrome() {
  document.documentElement.dataset.theme = state.settings.theme || 'dark';

  const versionPill = document.getElementById('app-version-pill');
  if (versionPill) versionPill.textContent = APP_VERSION;

  const pill = document.getElementById('sim-date-pill');
  const todayDot = formatYmdDot(getRefNowMs(), getAppTz());
  pill.textContent = state.settings.useDemoDate ? `${todayDot} (Demo)` : todayDot;

  // Sync status pill
  const syncDot = document.getElementById('sync-status-dot');
  const syncLbl = document.getElementById('sync-status-label');
  const configured = isSyncConfigured(state.settings);
  if (syncStatus.busy) {
    syncDot.textContent = '⟳';
    syncDot.style.color = 'var(--accent)';
    syncLbl.textContent = 'Syncing...';
  } else if (configured) {
    syncDot.textContent = '●';
    syncDot.style.color = 'var(--success)';
    syncLbl.textContent = 'Google Sync';
  } else {
    syncDot.textContent = '○';
    syncDot.style.color = 'var(--text-dim)';
    syncLbl.textContent = 'Local';
  }

  document.querySelectorAll('[data-view]').forEach((btn) => {
    const isAct = btn.dataset.view === currentView;
    btn.classList.toggle('active', isAct);
    if (isAct) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  const binsBadge = document.getElementById('bins-badge');
  if (state.ideaBins.length > 0) {
    binsBadge.hidden = false;
    binsBadge.textContent = String(state.ideaBins.length);
  } else {
    binsBadge.hidden = true;
  }

  const undoBtn = document.getElementById('btn-undo');
  undoBtn.disabled = !state.undoStack || state.undoStack.length === 0;
  const activeBatches = (state.undoBatches || []).filter((b) => !b.revertedAt && b.ops.length > 0);
  document.getElementById('history-batch-count').textContent = String(activeBatches.length);

  renderTimersBar();
}

function renderTimersBar() {
  const bar = document.getElementById('active-timers-bar');
  if (!state || !state.activeTimers || state.activeTimers.length === 0) {
    bar.innerHTML = '';
    return;
  }
  const now = Date.now();
  bar.innerHTML = state.activeTimers
    .map((tm) => {
      const elapsedMin = Math.floor((now - tm.startedAtMs) / 60000);
      const remMin = Math.max(0, tm.durationMin - elapsedMin);
      const h = Math.floor(remMin / 60);
      const m = remMin % 60;
      const remStr = remMin === 0 ? 'DONE!' : h > 0 ? `${h}h ${m}m left` : `${m}m left`;
      return `
        <span class="timer-pill" title="Running parallel/async background task">
          ⚡ ${esc(tm.label)} · <strong>${remStr}</strong>
          <button type="button" class="btn btn-xs btn-ghost" style="padding:0 4px;color:inherit" data-stop-timer="${tm.id}" title="Complete / dismiss timer">✕</button>
        </span>
      `;
    })
    .join('');

  bar.querySelectorAll('[data-stop-timer]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.activeTimers = state.activeTimers.filter((t) => t.id !== btn.dataset.stopTimer);
      persistAndRender('Background timer cleared', { skipAutoPush: true });
    })
  );
}

function applyPulledData(data) {
  if (!data) return;
  if (Array.isArray(data.projects)) state.projects = data.projects;
  if (Array.isArray(data.tasks)) state.tasks = data.tasks;
  if (Array.isArray(data.pantryItems)) state.pantryItems = data.pantryItems;
  if (Array.isArray(data.periodicTasks)) state.periodicTasks = data.periodicTasks;
  if (Array.isArray(data.nags)) state.nags = data.nags;
  if (Array.isArray(data.flaggedEmails)) state.flaggedEmails = data.flaggedEmails;
  if (Array.isArray(data.friends)) state.friends = data.friends;
  if (Array.isArray(data.completionsLog)) state.completionsLog = data.completionsLog;
  if (Array.isArray(data.changeLog)) state.changeLog = data.changeLog;
  if (Array.isArray(data.attentionLog)) state.attentionLog = data.attentionLog;
  if (Array.isArray(data.ideaBins)) state.ideaBins = data.ideaBins;
  if (Array.isArray(data.routedBlocks)) state.routedBlocks = data.routedBlocks;
  if (typeof data.journalText === 'string') state.journalText = data.journalText;
  if (Array.isArray(data.calendarEvents)) state.calendarEvents = data.calendarEvents;

  // Switch to live clock automatically when pulling real Google Workspace data
  state.settings.useDemoDate = false;
  state.settings.lastSyncedAt = data.syncedAt || new Date().toISOString();
  repairCorruptedDates(state);
}

const ctx = {
  get state() {
    return state;
  },
  get syncStatus() {
    return syncStatus;
  },
  get refNowMs() {
    return getRefNowMs();
  },
  get refDateStr() {
    return getRefDateStr();
  },
  get selectedProjectId() {
    return selectedProjectId;
  },
  toast,
  persistAndRender,

  navigate(view) {
    currentView = view;
    renderChrome();
    renderCurrentView();
  },

  selectProject(id) {
    selectedProjectId = id;
    if (currentView === 'projects') renderCurrentView();
  },

  // --- Path A Live Google Sync Actions ---

  async testGoogleConnection() {
    if (!isSyncConfigured(state.settings)) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const info = await pingGoogleWorkspace(state.settings.webAppUrl, state.settings.syncToken);
      state.settings.remoteMeta = info;
      logSync(true, `Connected to "${info.sheetName}" (${info.sheetId.slice(0, 10)}...)`);
      toast(`✓ Connected to Google Sheet "${info.sheetName}"`);
    } catch (err) {
      logSync(false, `Ping failed: ${err.message}`);
      toast(`Sync error: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async pullGoogleData() {
    if (!isSyncConfigured(state.settings)) {
      ctx.navigate('sync');
      return;
    }
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const data = await pullFromGoogleWorkspace(state.settings.webAppUrl, state.settings.syncToken, {
        timeZone: getAppTz()
      });
      applyPulledData(data);
      logSync(
        true,
        `Pulled ${data.projects?.length || 0} projects, ${data.tasks?.length || 0} tasks, ${data.calendarEvents?.length || 0} calendar events`
      );
      toast(`↓ Pulled live data from Google Workspace`);
    } catch (err) {
      logSync(false, `Pull failed: ${err.message}`);
      toast(`Pull error: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async pushGoogleData({ pushJournal = false, silent = false } = {}) {
    if (!isSyncConfigured(state.settings)) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const res = await pushStateToGoogleWorkspace(
        state.settings.webAppUrl,
        state.settings.syncToken,
        state,
        { pushJournal }
      );
      state.settings.lastSyncedAt = res.syncedAt || new Date().toISOString();
      logSync(true, `Pushed local state to Google Sheets${pushJournal ? ' + Journal Doc' : ''}`);
      if (!silent) toast('↑ Pushed state to Google Sheets');
    } catch (err) {
      logSync(false, `Push failed: ${err.message}`);
      if (!silent) toast(`Push error: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      state.tombstones = state.tombstones || {};
  await saveState(state);
      renderChrome();
      if (currentView === 'sync') renderCurrentView();
    }
  },

  async runGoogleScraper() {
    if (!isSyncConfigured(state.settings)) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const res = await runRemoteScraperAndPull(state.settings.webAppUrl, state.settings.syncToken, {
        journalMode: state.settings.journalRouteMode || 'stamp',
        timeZone: getAppTz()
      });
      if (res.data) applyPulledData(res.data);
      const s = res.scrapeRes || {};
      const r = res.routeRes || {};
      const t = res.tasksRes || {};
      const parts = [
        `${s.updatedCount || 0}/${s.scanned || 0} docs diffed`,
        `routed ${r.routedProjects || 0}→docs, ${r.routedBins || 0}→bins`
      ];
      if (s.crossRoutedCount) parts.push(`${s.crossRoutedCount} cross-doc >> routed`);
      if (!t.skipped && t.listTitle) parts.push(`Tasks: +${t.pushedLow || 0} low, ${t.checkedOffFromStore || 0} bought`);
      logSync(true, `Remote scrape: ${parts.join(' · ')}`);
      toast(`⚡ Remote scrape complete & synced!`);
    } catch (err) {
      logSync(false, `Remote scrape failed: ${err.message}`);
      toast(`Remote scrape error: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async syncGoogleTasks() {
    if (!isSyncConfigured(state.settings)) {
      toast('Configure Path A Google Sync first');
      return;
    }
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      await pushStateToGoogleWorkspace(state.settings.webAppUrl, state.settings.syncToken, state);
      const res = await syncRemoteGoogleTasks(state.settings.webAppUrl, state.settings.syncToken);
      if (res.data) applyPulledData(res.data);
      const t = res.tasksRes || {};
      logSync(
        true,
        `Google Tasks ("${t.listTitle}"): pushed ${t.pushedLow || 0} low, checked off ${t.checkedOffFromStore || 0} bought, imported ${t.importedVoiceItems || 0} new`
      );
      toast(`☑ Synced "${t.listTitle}" (${t.pushedLow || 0} low, ${t.checkedOffFromStore || 0} bought)`);
    } catch (err) {
      logSync(false, `Google Tasks sync failed: ${err.message}`);
      toast(`Google Tasks: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async syncProjectToGoogleTasks(projectId) {
    if (!isSyncConfigured(state.settings)) {
      toast('Connect Path A Google Sync in the COTS Sync tab to sync checklists to Google Tasks');
      return;
    }
    try {
      toast('Syncing project milestones with Google Tasks...');
      await pushStateToGoogleWorkspace(state.settings.webAppUrl, state.settings.syncToken, state);
      const res = await syncRemoteProjectToTasks(state.settings.webAppUrl, state.settings.syncToken, projectId);
      if (res.data) applyPulledData(res.data);
      const r = res.res || {};
      logSync(
        true,
        `Tasks list "${r.listTitle}": exported ${r.exported || 0}, completed ${r.completedFromRemote || 0}, imported ${r.importedNew || 0}`
      );
      await persistAndRender(`☑ Synced checklist with Google Tasks "${r.listTitle}"`, { skipAutoPush: true });
    } catch (err) {
      logSync(false, `Project Tasks sync failed: ${err.message}`);
      toast(`Tasks sync error: ${err.message}`);
    }
  },

  openPhonePairingQr() {
    if (!isSyncConfigured(state.settings)) {
      toast('Save your Web App URL and SYNC_TOKEN first');
      return;
    }
    const dlg = document.getElementById('dlg-qr');
    renderQrModalBody();
    if (!dlg.open) dlg.showModal();
  },

  openProject(projectId) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj) return;
    selectedProjectId = projectId;
    openWorkbenchProjectId = projectId;
    workbenchOpenedAtMs = Date.now();

    state.attentionLog.push({
      id: `AT_${Date.now()}`,
      projectId,
      openedAt: getRefIso(),
      dwellSec: 25
    });
    saveState(state);

    const dlg = document.getElementById('dlg-project');
    const body = document.getElementById('project-workbench-body');
    renderProjectWorkbench(body, projectId, ctx);
    if (!dlg.open) dlg.showModal();
  },

  saveProjectTab(projectId, tabName, newText) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const oldText = proj.tabs?.[tabName] || '';
    if (oldText === newText) {
      toast('No changes to save');
      return;
    }
    const diff = computeTextDiffMagnitude(oldText, newText);
    proj.tabs[tabName] = newText;
    proj.updatedAt = new Date().toISOString();

    // Extract any foreign `>> #tag: note` lines to target project docs
    const crossCount = routeCrossDocLines(state, projectId, tabName, { refDateIso: getRefIso() });

    recordMutation(state, {
      entityType: 'project',
      entityId: projectId,
      projectId,
      field: `tab:${tabName}`,
      oldVal: oldText,
      newVal: proj.tabs[tabName],
      changeWeight: Math.max(0.25, diff.weight),
      label: `Edited ${proj.title} [${tabName}] (Δ${diff.deltaAbs} chars)`,
      timestamp: getRefIso()
    });
    const crossMsg = crossCount > 0 ? ` + cross-routed ${crossCount} >> note(s)` : '';
    persistAndRender(`Saved ${tabName} tab (Δ${diff.deltaAbs} chars, weight +${diff.weight})${crossMsg}`);

    // Push directly into real Google Doc tab if connected!
    if (isSyncConfigured(state.settings) && proj.docId) {
      updateRemoteDocTab(state.settings.webAppUrl, state.settings.syncToken, {
        docId: proj.docId,
        projectId: proj.id,
        tabName,
        text: proj.tabs[tabName]
      })
        .then(() => logSync(true, `Synced [${tabName}] tab to Google Doc "${proj.title}"`))
        .catch((err) => logSync(false, `Doc tab push failed: ${err.message}`));
    }
  },

  addProjectLink(projectId, { type, label, url }) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj) return;
    proj.links = proj.links || [];
    proj.links.push({ type, label, url });
    proj.updatedAt = new Date().toISOString();
    persistAndRender(`Linked ${type}: ${label}`);
  },

  removeProjectLink(projectId, idx) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj || !proj.links) return;
    proj.links.splice(idx, 1);
    proj.updatedAt = new Date().toISOString();
    persistAndRender('Removed linked artifact');
  },

  addProjectStep(projectId, { title, activeMin, executionMode, passiveMin }) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const projTasks = state.tasks.filter((t) => t.projectId === projectId);
    const maxRank = projTasks.reduce((m, t) => Math.max(m, t.lexorank || 0), 0);
    const newTask = {
      id: `T_${Date.now()}`,
      projectId,
      title,
      status: 'todo',
      activeMin,
      passiveMin: executionMode === 'async_trigger' ? passiveMin : 0,
      executionMode,
      dueAt: null,
      lexorank: maxRank + 1000,
      updatedAt: new Date().toISOString()
    };
    state.tasks.push(newTask);

    const suffix =
      executionMode === 'async_trigger'
        ? ` [${activeMin}m] [@async:${passiveMin}m]`
        : executionMode === 'parallel_human'
        ? ` [${activeMin}m] [@parallel]`
        : ` [${activeMin}m]`;
    proj.tabs.Milestones = ((proj.tabs.Milestones || '') + `\n- [ ] ${title}${suffix}`).trim();

    recordMutation(state, {
      entityType: 'task',
      entityId: newTask.id,
      projectId,
      field: '__create__',
      oldVal: null,
      newVal: newTask,
      changeWeight: 1.0,
      label: `Added step "${title}" to ${proj.title}`,
      timestamp: getRefIso()
    });
    persistAndRender(`Added step to ${proj.title}`);
  },

  toggleTaskDone(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const oldStatus = task.status;
    const newStatus = oldStatus === 'done' ? 'todo' : 'done';
    task.status = newStatus;
    task.updatedAt = new Date().toISOString();

    if (newStatus === 'done') {
      state.completionsLog.push({
        id: `CMP_${Date.now()}`,
        itemId: task.id,
        itemTitle: task.title,
        projectId: task.projectId,
        category: 'Task',
        completedAt: getRefIso(),
        source: 'app'
      });
    }

    recordMutation(state, {
      entityType: 'task',
      entityId: task.id,
      projectId: task.projectId,
      field: 'status',
      oldVal: oldStatus,
      newVal: newStatus,
      changeWeight: 1.0,
      label: `${newStatus === 'done' ? 'Completed' : 'Reopened'} "${task.title}"`,
      timestamp: getRefIso()
    });
    persistAndRender(newStatus === 'done' ? `Checked off: ${task.title}` : `Reopened: ${task.title}`);
  },

  startAsyncTimer(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const exists = state.activeTimers.find((t) => t.taskId === taskId);
    if (exists) {
      toast(`Timer already running for ${task.title}`);
      return;
    }
    state.activeTimers.push({
      id: `TMR_${Date.now()}`,
      taskId: task.id,
      projectId: task.projectId,
      label: task.title.slice(0, 28),
      startedAtMs: Date.now(),
      durationMin: task.passiveMin || 60
    });
    persistAndRender(`Started background timer (${task.passiveMin || 60}m) + end reminder`, { skipAutoPush: true });
  },

  cycleCalendarDri(evId, field) {
    const ev = state.calendarEvents.find((e) => e.id === evId);
    if (!ev) return;
    const order = ['Me', 'Partner', 'Unassigned'];
    const oldVal = ev[field] || 'Unassigned';
    const nextVal = order[(order.indexOf(oldVal) + 1) % order.length];
    ev[field] = nextVal;

    recordMutation(state, {
      entityType: 'calendar',
      entityId: ev.id,
      field,
      oldVal,
      newVal: nextVal,
      changeWeight: 0.25,
      label: `${ev.title} ${field === 'dropoffDri' ? 'Dropoff' : 'Pickup'} DRI → ${nextVal}`,
      timestamp: getRefIso()
    });
    const alarmNote =
      nextVal === 'Me'
        ? field === 'pickupDri'
          ? ' (Scheduled companion before-end pickup alarm!)'
          : ' (Scheduled before-start alarm!)'
        : ' (No alarm on your device)';
    persistAndRender(`${ev.title}: ${field === 'dropoffDri' ? 'Dropoff' : 'Pickup'} → ${nextVal}${alarmNote}`, {
      skipAutoPush: true
    });

    // Update real Google Calendar event & companion before-end reminder if connected!
    if (isSyncConfigured(state.settings) && !ev.id.startsWith('CAL-')) {
      updateRemoteCalendarDri(state.settings.webAppUrl, state.settings.syncToken, {
        eventId: ev.id,
        dropoffDri: ev.dropoffDri,
        pickupDri: ev.pickupDri
      })
        .then(() => logSync(true, `Updated Google Calendar DRI & companion alarm for "${ev.title}"`))
        .catch((err) => logSync(false, `Calendar DRI update failed: ${err.message}`));
    }
  },

  addNag(title) {
    const nowIso = new Date().toISOString();
    const nag = { id: `NAG_${Date.now()}`, title, done: false, createdAt: getRefIso(), updatedAt: nowIso };
    state.nags.unshift(nag);
    recordMutation(state, {
      entityType: 'nag',
      entityId: nag.id,
      field: '__create__',
      oldVal: null,
      newVal: nag,
      changeWeight: 0.25,
      label: `Added nag "${title}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`Added nag: ${title}`);
  },

  deleteNag(nagId) {
    const idx = state.nags.findIndex((n) => n.id === nagId);
    if (idx < 0) return;
    const [removed] = state.nags.splice(idx, 1);
    recordTombstone('nag', removed.id);
    recordMutation(state, {
      entityType: 'nag',
      entityId: removed.id,
      field: '__delete__',
      oldVal: removed,
      newVal: null,
      changeWeight: 0,
      label: `Deleted nag "${removed.title}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`Removed nag`);
  },

  toggleNagDone(nagId) {
    const nag = state.nags.find((n) => n.id === nagId);
    if (!nag) return;
    nag.done = !nag.done;
    nag.updatedAt = new Date().toISOString();
    if (nag.done) {
      state.completionsLog.push({
        id: `CMP_${Date.now()}`,
        itemId: nag.id,
        itemTitle: nag.title,
        category: 'Nag',
        completedAt: getRefIso(),
        source: 'app'
      });
    }
    persistAndRender(nag.done ? `Cleared nag: ${nag.title}` : `Restored nag`);
  },

  togglePantryItem(itemId) {
    const item = state.pantryItems.find((p) => p.id === itemId);
    if (!item) return;
    const oldState = item.state;
    if (oldState === 'LOW') {
      const daysSince = Math.max(1, Math.round((getRefNowMs() - Date.parse(item.lastBoughtAt)) / 86400000));
      item.medianCycleDays = Math.max(2, Math.round((item.medianCycleDays * 2 + daysSince) / 3));
      item.state = 'STOCKED';
      item.lastBoughtAt = getRefIso();
      item.updatedAt = new Date().toISOString();
      state.completionsLog.push({
        id: `CMP_${Date.now()}`,
        itemId: item.id,
        itemTitle: item.name,
        category: 'Pantry',
        completedAt: getRefIso(),
        source: 'app'
      });
      recordMutation(state, {
        entityType: 'pantry',
        entityId: item.id,
        field: 'state',
        oldVal: oldState,
        newVal: 'STOCKED',
        changeWeight: 0.5,
        label: `Bought ${item.name} (logged replenishment)`,
        timestamp: getRefIso()
      });
      persistAndRender(`✓ Marked ${item.name} bought (cycle now ~${item.medianCycleDays}d)`);
    } else {
      item.state = 'LOW';
      item.updatedAt = new Date().toISOString();
      recordMutation(state, {
        entityType: 'pantry',
        entityId: item.id,
        field: 'state',
        oldVal: oldState,
        newVal: 'LOW',
        changeWeight: 0.25,
        label: `Flagged ${item.name} as LOW`,
        timestamp: getRefIso()
      });
      persistAndRender(`🔴 Added ${item.name} to Low Groceries / Shopping List`);
    }
  },

  addPantryItem(name, initialState = 'LOW') {
    const existing = state.pantryItems.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      existing.state = 'LOW';
      persistAndRender(`🔴 Flagged ${existing.name} as LOW`);
      return;
    }
    const item = {
      id: `PAN_${Date.now()}`,
      name,
      category: 'Groceries',
      state: initialState,
      lastBoughtAt: new Date(getRefNowMs() - 7 * 86400000).toISOString(),
      medianCycleDays: 7,
      updatedAt: new Date().toISOString()
    };
    state.pantryItems.push(item);
    recordMutation(state, {
      entityType: 'pantry',
      entityId: item.id,
      field: '__create__',
      oldVal: null,
      newVal: item,
      changeWeight: 0.25,
      label: `Added pantry staple ${name}`,
      timestamp: getRefIso()
    });
    persistAndRender(`🔴 Added ${name} to Low Groceries`);
  },

  addPeriodicTask({ title, recurMode, cadenceDays, dayOfWeek, dayOfMonth, leadWindowDays, nextDueAt }) {
    const nowIso = new Date().toISOString();
    const tz = getAppTz();
    const dueDot = nextDueAt
      ? formatYmdDot(nextDueAt, tz, getRefNowMs())
      : computeNextPeriodicDue({ recurMode, cadenceDays, dayOfWeek, dayOfMonth }, getRefNowMs(), tz);
    const pt = {
      id: `PER_${Date.now()}`,
      title,
      recurMode: recurMode || 'after_completion',
      cadenceDays: Number(cadenceDays) || 30,
      dayOfWeek,
      dayOfMonth,
      leadWindowDays: Number(leadWindowDays) ?? 3,
      nextDueAt: dueDot,
      lastCompletedAt: getRefIso(),
      updatedAt: nowIso
    };
    state.periodicTasks.push(pt);
    recordMutation(state, {
      entityType: 'periodic',
      entityId: pt.id,
      field: '__create__',
      oldVal: null,
      newVal: pt,
      changeWeight: 0.25,
      label: `Added periodic task "${title}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`Added periodic task: ${title}`);
  },

  deletePeriodicTask(perId) {
    const idx = state.periodicTasks.findIndex((p) => p.id === perId);
    if (idx < 0) return;
    const [removed] = state.periodicTasks.splice(idx, 1);
    recordTombstone('periodic', removed.id);
    recordMutation(state, {
      entityType: 'periodic',
      entityId: removed.id,
      field: '__delete__',
      oldVal: removed,
      newVal: null,
      changeWeight: 0,
      label: `Deleted periodic "${removed.title}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`Removed periodic task: ${removed.title}`);
  },

  completePeriodicTask(perId) {
    const pt = state.periodicTasks.find((p) => p.id === perId);
    if (!pt) return;
    const oldDue = pt.nextDueAt;
    pt.lastCompletedAt = getRefIso();
    pt.nextDueAt = computeNextPeriodicDue(pt, getRefNowMs(), getAppTz());
    pt.updatedAt = new Date().toISOString();

    state.completionsLog.push({
      id: `CMP_${Date.now()}`,
      itemId: pt.id,
      itemTitle: pt.title,
      category: 'Periodic',
      completedAt: getRefIso(),
      source: 'app'
    });
    recordMutation(state, {
      entityType: 'periodic',
      entityId: pt.id,
      field: 'nextDueAt',
      oldVal: oldDue,
      newVal: pt.nextDueAt,
      changeWeight: 0.5,
      label: `Completed periodic "${pt.title}" → next ${pt.nextDueAt}`,
      timestamp: getRefIso()
    });
    persistAndRender(`✓ ${pt.title} done — next due ${pt.nextDueAt}`);
  },

  clearFlaggedEmail(emId) {
    const em = state.flaggedEmails.find((e) => e.id === emId);
    if (!em) return;
    em.done = true;
    em.updatedAt = new Date().toISOString();
    persistAndRender(`Cleared GTD email: ${em.subject}`);
  },

  addFriend({ name, email, targetCadenceDays, note }) {
    const nowIso = new Date().toISOString();
    const fr = {
      id: `FR_${Date.now()}`,
      name,
      email: email || '',
      targetCadenceDays: Number(targetCadenceDays) || 60,
      lastContactedAt: new Date(getRefNowMs() - (Number(targetCadenceDays) || 60) * 86400000).toISOString(),
      note: note || '',
      updatedAt: nowIso
    };
    state.friends.push(fr);
    recordMutation(state, {
      entityType: 'friend',
      entityId: fr.id,
      field: '__create__',
      oldVal: null,
      newVal: fr,
      changeWeight: 0.25,
      label: `Added friend "${name}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`👋 Added friend: ${name}`);
  },

  deleteFriend(friendId) {
    const idx = state.friends.findIndex((f) => f.id === friendId);
    if (idx < 0) return;
    const [removed] = state.friends.splice(idx, 1);
    recordTombstone('friend', removed.id);
    recordMutation(state, {
      entityType: 'friend',
      entityId: removed.id,
      field: '__delete__',
      oldVal: removed,
      newVal: null,
      changeWeight: 0,
      label: `Removed friend "${removed.name}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`Removed ${removed.name} from Friends`);
  },

  checkInFriend(friendId) {
    const fr = state.friends.find((f) => f.id === friendId);
    if (!fr) return;
    const oldDate = fr.lastContactedAt;
    fr.lastContactedAt = getRefIso();
    fr.updatedAt = new Date().toISOString();
    state.completionsLog.push({
      id: `CMP_${Date.now()}`,
      itemId: fr.id,
      itemTitle: `Checked in with ${fr.name}`,
      category: 'Friend',
      completedAt: getRefIso(),
      source: 'app'
    });
    recordMutation(state, {
      entityType: 'friend',
      entityId: fr.id,
      field: 'lastContactedAt',
      oldVal: oldDate,
      newVal: fr.lastContactedAt,
      changeWeight: 0.5,
      label: `Checked in with ${fr.name}`,
      timestamp: getRefIso()
    });
    persistAndRender(`👋 Logged check-in with ${fr.name}`);
  },

  setScorePreset(preset) {
    state.settings.scorePreset = preset;
    persistAndRender(null, { skipAutoPush: true });
  },

  setZoomLevel(lvl) {
    state.settings.zoomLevel = Math.max(0, Math.min(3, lvl));
    persistAndRender(null, { skipAutoPush: true });
  },

  reorderProjectBefore(sourceId, targetId) {
    const ordered = getOrderedProjects(state, getRefNowMs());
    const fromIdx = ordered.findIndex((o) => o.project.id === sourceId);
    const toIdx = ordered.findIndex((o) => o.project.id === targetId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const src = ordered[fromIdx].project;
    src.updatedAt = new Date().toISOString();
    const preset = state.settings.scorePreset;

    if (preset === 'manual') {
      const prevRank = toIdx > 0 ? ordered[toIdx - 1].project.lexorank : null;
      const nextRank = ordered[toIdx].project.lexorank;
      const oldRank = src.lexorank;
      src.lexorank = rankBetween(prevRank, nextRank);
      recordMutation(state, {
        entityType: 'project',
        entityId: src.id,
        projectId: src.id,
        field: 'lexorank',
        oldVal: oldRank,
        newVal: src.lexorank,
        changeWeight: 0.25,
        label: `Reordered "${src.title}"`,
        timestamp: getRefIso()
      });
    } else {
      const aboveScore = toIdx > 0 ? ordered[toIdx - 1].metrics.score : Math.min(1, ordered[0].metrics.score + 0.08);
      const belowScore = ordered[toIdx].metrics.score;
      const desiredScore = (aboveScore + belowScore) / 2;
      const currentScore = ordered[fromIdx].metrics.score;
      const wM = WEIGHT_PRESETS[preset]?.m || 0.25;
      const deltaBoost = (desiredScore - currentScore) / Math.max(0.1, wM);
      const oldBoost = src.manualBoost || 0;
      src.manualBoost = Number(Math.max(-0.5, Math.min(0.8, oldBoost + deltaBoost)).toFixed(3));
      recordMutation(state, {
        entityType: 'project',
        entityId: src.id,
        projectId: src.id,
        field: 'manualBoost',
        oldVal: oldBoost,
        newVal: src.manualBoost,
        changeWeight: 0.25,
        label: `Adjusted priority boost for "${src.title}"`,
        timestamp: getRefIso()
      });
    }
    selectedProjectId = src.id;
    persistAndRender(`Moved "${src.title}"`);
  },

  moveProjectByDirection(projectId, delta) {
    const ordered = getOrderedProjects(state, getRefNowMs());
    const idx = ordered.findIndex((o) => o.project.id === projectId);
    if (idx < 0) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= ordered.length) return;

    const src = ordered[idx].project;
    src.updatedAt = new Date().toISOString();
    const preset = state.settings.scorePreset;

    if (preset === 'manual') {
      const prevRank =
        delta < 0
          ? targetIdx > 0
            ? ordered[targetIdx - 1].project.lexorank
            : null
          : ordered[targetIdx].project.lexorank;
      const nextRank =
        delta < 0
          ? ordered[targetIdx].project.lexorank
          : targetIdx + 1 < ordered.length
          ? ordered[targetIdx + 1].project.lexorank
          : null;
      const oldRank = src.lexorank;
      src.lexorank = rankBetween(prevRank, nextRank);
      recordMutation(state, {
        entityType: 'project',
        entityId: src.id,
        projectId: src.id,
        field: 'lexorank',
        oldVal: oldRank,
        newVal: src.lexorank,
        changeWeight: 0.25,
        label: `Moved "${src.title}" ${delta < 0 ? 'up' : 'down'}`,
        timestamp: getRefIso()
      });
    } else {
      const targetScore = ordered[targetIdx].metrics.score;
      const neighborScore =
        delta < 0
          ? targetIdx > 0
            ? ordered[targetIdx - 1].metrics.score
            : Math.min(1, targetScore + 0.08)
          : targetIdx + 1 < ordered.length
          ? ordered[targetIdx + 1].metrics.score
          : Math.max(0, targetScore - 0.08);
      const desiredScore = (targetScore + neighborScore) / 2;
      const wM = WEIGHT_PRESETS[preset]?.m || 0.25;
      const deltaBoost = (desiredScore - ordered[idx].metrics.score) / Math.max(0.1, wM);
      const oldBoost = src.manualBoost || 0;
      src.manualBoost = Number(Math.max(-0.5, Math.min(0.8, oldBoost + deltaBoost)).toFixed(3));
      recordMutation(state, {
        entityType: 'project',
        entityId: src.id,
        projectId: src.id,
        field: 'manualBoost',
        oldVal: oldBoost,
        newVal: src.manualBoost,
        changeWeight: 0.25,
        label: `Boosted "${src.title}" ${delta < 0 ? 'up' : 'down'}`,
        timestamp: getRefIso()
      });
    }
    selectedProjectId = src.id;
    persistAndRender();
  },

  setJournalRouteMode(mode) {
    state.settings.journalRouteMode = mode;
    persistAndRender(null, { skipAutoPush: true });
  },

  updateJournalText(newText, silent = false) {
    if (newText === state.journalText) return;
    const oldText = state.journalText;
    state.journalText = newText;
    recordMutation(state, {
      entityType: 'journal',
      entityId: 'journal_inbox',
      field: 'text',
      oldVal: oldText,
      newVal: newText,
      changeWeight: 0,
      label: 'Edited Journal_Inbox.gdoc',
      timestamp: getRefIso()
    });
    if (!silent) persistAndRender('Saved Journal_Inbox.gdoc', { pushJournal: true });
  },

  async triggerJournalRouter() {
    if (isSyncConfigured(state.settings)) {
      await ctx.pushGoogleData({ pushJournal: true, silent: true });
      await ctx.runGoogleScraper();
      return;
    }

    const res = runJournalRouter(state, {
      mode: state.settings.journalRouteMode || 'stamp',
      refDateIso: getRefIso()
    });
    const total = res.routedToProjects.length + res.routedToBins.length;
    if (total === 0) {
      toast('Nothing new to route (all tagged blocks already extracted)');
      return;
    }
    persistAndRender(
      `Routed ${res.routedToProjects.length} block(s) → Project Docs & ${res.routedToBins.length} → Idea Bins`
    );
  },

  async promoteIdeaBin(binId) {
    const idx = state.ideaBins.findIndex((b) => b.id === binId);
    if (idx < 0) return;
    const bin = state.ideaBins[idx];
    const title = bin.tag
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
    const logSeed = bin.snippets.map((s) => `${formatYmdDot(s.capturedAt, getAppTz())}:\n${s.text}`).join('\n\n');

    const proj = await createTemplateProject({
      title,
      category: bin.suggestedCategory || 'Personal',
      primaryTag: bin.tag,
      dueAt: null,
      priority: 0.55,
      summary: `Promoted from coalesced #${bin.tag} Idea Bin (${bin.snippets.length} snippets).`,
      initialLog: logSeed
    });
    state.ideaBins.splice(idx, 1);
    recordTombstone('bin', bin.id);
    await persistAndRender(`Cloned 4-Tab Project Doc for "${proj.title}"!`);
    ctx.openProject(proj.id);
  },

  async resetDemoState() {
    const savedUrl = state.settings.webAppUrl || '';
    const savedToken = state.settings.syncToken || '';
    await clearState();
    state = createSeedState();
    state.settings.webAppUrl = savedUrl;
    state.settings.syncToken = savedToken;
    await persistAndRender('Reset to 2026-06-12 demo dataset', { skipAutoPush: true });
  },

  async forceRefreshApp() {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {}
    window.location.reload();
  }
};

async function createTemplateProject({ title, category, primaryTag, dueAt, priority, summary, initialLog = '' }) {
  // If Path A Google Sync is configured, clone the REAL 4-tab template in Google Drive!
  if (isSyncConfigured(state.settings)) {
    try {
      toast(`Cloning Project_Template in Google Drive for "${title}"...`);
      const remoteProj = await createRemoteProjectDoc(state.settings.webAppUrl, state.settings.syncToken, {
        title,
        category,
        primaryTag,
        dueAt,
        priority,
        summary,
        initialLog
      });
      state.projects.unshift(remoteProj);
      logSync(true, `Cloned live Google Doc for "${remoteProj.title}"`);
      return remoteProj;
    } catch (err) {
      logSync(false, `Remote clone failed (created locally): ${err.message}`);
    }
  }

  const slug = (primaryTag || title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  const id = `PT-${101 + state.projects.length}`;
  const minRank = state.projects.reduce((m, p) => Math.min(m, p.lexorank || 1000), 1000);
  const nowIso = getRefIso();
  const tz = getAppTz();
  const dueDot = dueAt ? formatYmdDot(dueAt, tz, getRefNowMs()) : null;
  const dateDot = formatYmdDot(nowIso, tz);
  const project = {
    id,
    title,
    category: category || 'Personal',
    primaryTag: slug || id.toLowerCase(),
    tags: [slug || id.toLowerCase(), (category || 'personal').toLowerCase()],
    status: 'active',
    priority: Number(priority) || 0.5,
    manualBoost: 0,
    dueAt: dueDot,
    lexorank: minRank - 1000,
    docId: '',
    docUrl: `https://docs.google.com/document/d/demo-${slug}/edit`,
    links: [{ type: 'gdoc', label: `${title} (4-Tab Doc)`, url: `https://docs.google.com/document/d/demo-${slug}/edit` }],
    createdAt: nowIso,
    updatedAt: new Date().toISOString(),
    tabs: {
      Summary: `Category: ${category}\nTags: #${slug}\nStatus: Active${dueDot ? `\nDue: ${dueDot}` : ''}\n\n${summary || 'Conceptual overview & goals.'}`,
      Milestones: `- [ ] Define first concrete next step [15m]`,
      Log: initialLog || `${dateDot}: Cloned from Project_Template.gdoc (Summary · Milestones · Log · Research).`,
      Research: `Reference links & open questions:`
    }
  };
  state.projects.unshift(project);
  recordMutation(state, {
    entityType: 'project',
    entityId: project.id,
    projectId: project.id,
    field: '__create__',
    oldVal: null,
    newVal: project,
    changeWeight: 2.5,
    label: `Created 4-tab Project Doc "${title}"`,
    timestamp: nowIso
  });
  return project;
}

function renderCurrentView() {
  const main = document.getElementById('main-content');
  if (currentView === 'today') renderTodayView(main, ctx);
  else if (currentView === 'treemap') renderTreemapView(main, ctx);
  else if (currentView === 'projects') renderProjectsView(main, ctx);
  else if (currentView === 'journal') renderJournalView(main, ctx);
  else if (currentView === 'sync') renderSyncView(main, ctx);
}

function openQuickCapture(prefill = '') {
  const dlg = document.getElementById('dlg-capture');
  const input = document.getElementById('capture-input');
  input.value = prefill;
  updateCapturePreview();
  if (!dlg.open) dlg.showModal();
  setTimeout(() => input.focus(), 20);
}

function updateCapturePreview() {
  const input = document.getElementById('capture-input');
  const prev = document.getElementById('capture-preview');
  const parsed = parseQuickCapture(input.value, state);

  if (parsed.kind === 'empty') {
    prev.innerHTML = `<span class="muted small">Start typing to see live tag, duration, parallel, and routing detection...</span>`;
    return;
  }
  if (parsed.kind === 'new_project') {
    prev.innerHTML = `<span class="badge badge-success">📄 Clone 4-Tab Project Doc: "${esc(parsed.title)}"</span>`;
    return;
  }
  if (parsed.kind === 'pantry_low') {
    prev.innerHTML = `<span class="badge badge-danger">🛒 Flag Low Grocery: "${esc(parsed.itemName)}"</span>`;
    return;
  }
  if (parsed.kind === 'nag') {
    prev.innerHTML = `<span class="badge badge-warn">🔔 Add Quick Nag: "${esc(parsed.title)}"</span>`;
    return;
  }
  if (parsed.kind === 'friend') {
    prev.innerHTML = `<span class="badge badge-cyan">👋 Add Friend: "${esc(parsed.name)}" (every ${parsed.targetCadenceDays}d)</span>`;
    return;
  }
  if (parsed.kind === 'periodic') {
    prev.innerHTML = `<span class="badge badge-accent">🔄 Add Periodic: "${esc(parsed.title)}" (every ${parsed.cadenceDays}d, lead ${parsed.leadWindowDays}d)</span>`;
    return;
  }

  const pills = [];
  if (parsed.matchedProject) {
    pills.push(`<span class="badge badge-accent">→ ${esc(parsed.matchedProject.title)} (${parsed.targetTab})</span>`);
  } else if (parsed.tags.length > 0) {
    pills.push(`<span class="badge badge-purple">🌱 Idea Bin #${esc(parsed.tags[0])}</span>`);
  } else {
    pills.push(`<span class="badge">📥 Journal Inbox (Untagged)</span>`);
  }
  pills.push(`<span class="badge">⏱ ${parsed.activeMin}m active</span>`);
  if (parsed.executionMode === 'async_trigger') {
    pills.push(`<span class="badge badge-purple">⚡ Async (${parsed.passiveMin}m wait)</span>`);
  } else if (parsed.executionMode === 'parallel_human') {
    pills.push(`<span class="badge badge-cyan">Parallel OK</span>`);
  }
  prev.innerHTML = pills.join('');
}

async function handleQuickCaptureSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('capture-input');
  const alsoJournal = document.getElementById('capture-to-journal').checked;
  const raw = input.value.trim();
  if (!raw) return;

  const parsed = parseQuickCapture(raw, state);
  const dateStamp = formatYmdDot(getRefNowMs(), getAppTz());

  if (parsed.kind === 'new_project') {
    document.getElementById('dlg-capture').close();
    const proj = await createTemplateProject({
      title: parsed.title,
      category: 'Personal',
      primaryTag: parsed.tags[0] || parsed.title,
      dueAt: null,
      priority: 0.5,
      summary: 'Created via Quick Capture.'
    });
    await persistAndRender(`Created 4-tab Project Doc "${proj.title}"`);
    return;
  }

  if (parsed.kind === 'pantry_low') {
    ctx.addPantryItem(parsed.itemName, 'LOW');
    document.getElementById('dlg-capture').close();
    return;
  }
  if (parsed.kind === 'nag') {
    ctx.addNag(parsed.title);
    document.getElementById('dlg-capture').close();
    return;
  }
  if (parsed.kind === 'friend') {
    ctx.addFriend({ name: parsed.name, targetCadenceDays: parsed.targetCadenceDays, email: '', note: '' });
    document.getElementById('dlg-capture').close();
    return;
  }
  if (parsed.kind === 'periodic') {
    ctx.addPeriodicTask({
      title: parsed.title,
      recurMode: 'after_completion',
      cadenceDays: parsed.cadenceDays,
      leadWindowDays: parsed.leadWindowDays
    });
    document.getElementById('dlg-capture').close();
    return;
  }

  if (parsed.matchedProject) {
    if (parsed.targetTab === 'Milestones') {
      ctx.addProjectStep(parsed.matchedProject.id, {
        title: parsed.cleanText,
        activeMin: parsed.activeMin,
        executionMode: parsed.executionMode,
        passiveMin: parsed.passiveMin
      });
    } else {
      const oldTab = parsed.matchedProject.tabs[parsed.targetTab] || '';
      const updated = `${oldTab}\n${dateStamp}: ${parsed.cleanText}`.trim();
      ctx.saveProjectTab(parsed.matchedProject.id, parsed.targetTab, updated);
    }
  } else if (parsed.kind === 'idea_bin') {
    const tag = parsed.tags[0];
    let bin = state.ideaBins.find((b) => b.tag === tag);
    if (!bin) {
      bin = { id: `bin_${Date.now()}`, tag, suggestedCategory: 'Personal', snippets: [] };
      state.ideaBins.unshift(bin);
    }
    bin.snippets.push({ id: `sn_${Date.now()}`, text: parsed.cleanText, capturedAt: getRefIso() });
    toast(`Added thought to Idea Bin #${tag}`);
  }

  if (alsoJournal || parsed.kind === 'inbox_note') {
    const marker = parsed.matchedProject ? `  ✓ [→ ${parsed.matchedProject.title}]` : '';
    state.journalText = `${state.journalText.trim()}\n\n${raw}${marker}`;
  }

  document.getElementById('dlg-capture').close();
  persistAndRender(null, { pushJournal: alsoJournal || parsed.kind === 'inbox_note' });
}

function renderQrModalBody() {
  const body = document.getElementById('qr-modal-body');
  const currentUrl = window.location.origin + window.location.pathname;
  const defaultTarget = state.settings.phoneAppUrl || currentUrl;

  body.innerHTML = `
    <div class="form-grid">
      <label class="field">
        <span>Target App URL for Phone (your GitHub Pages / Netlify HTTPS URL, or PC Wi-Fi IP)</span>
        <input
          id="qr-target-url"
          type="url"
          value="${esc(defaultTarget)}"
          placeholder="https://your-name.github.io/projtodo/"
        />
      </label>
      <div id="qr-localhost-warn"></div>
      <div id="qr-preview-frame" class="qr-frame"></div>
    </div>
  `;

  const input = body.querySelector('#qr-target-url');
  const warnBox = body.querySelector('#qr-localhost-warn');
  const frame = body.querySelector('#qr-preview-frame');

  const updateQr = () => {
    const targetUrl = input.value.trim();
    state.settings.phoneAppUrl = targetUrl;
    saveState(state);

    const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(targetUrl);
    warnBox.innerHTML = isLocalhost
      ? `<div class="row-item ramp-amber small"><span>⚠ <strong>Heads up:</strong> <code>localhost</code> won't open on your phone. Paste your hosted HTTPS URL (GitHub Pages / Netlify / Tailscale) or PC Wi-Fi IP above and the QR code will update live.</span></div>`
      : '';

    if (!targetUrl) {
      frame.innerHTML = `<span class="muted small">Enter your app URL above to generate the pairing QR code.</span>`;
      return;
    }

    try {
      const pairUrl = buildPairingUrl(targetUrl, state.settings.webAppUrl, state.settings.syncToken);
      const { svg, version, size } = renderQrSvg(pairUrl, { quiet: 4, pixelSize: 248 });
      frame.innerHTML = `
        <div class="qr-svg-wrap">${svg}</div>
        <div class="small muted">
          QR Version ${version} (${size}×${size}) · ${pairUrl.length} chars · ECC-L
        </div>
      `;
    } catch (err) {
      frame.innerHTML = `<span class="badge badge-danger">Could not generate QR: ${esc(err.message)}</span>`;
    }
  };

  input.addEventListener('input', updateQr);
  updateQr();
}

function openTimeMachine() {
  const dlg = document.getElementById('dlg-timemachine');
  renderTimeMachineBody();
  if (!dlg.open) dlg.showModal();
}

function renderTimeMachineBody() {
  const body = document.getElementById('timemachine-body');
  const batches = state.undoBatches || [];

  if (batches.length === 0) {
    body.innerHTML = `<p class="muted">No edits recorded yet. Reorder a project, edit a Doc tab, toggle a Pantry item, or run the Journal Router to see 1-hour coalesced change batches appear here!</p>`;
    return;
  }

  body.innerHTML = batches
    .map((b) => {
      const isReverted = Boolean(b.revertedAt);
      const bucketLabel = `${formatYmdDot(b.hourBucket, getAppTz())} ${formatZonedTime(Date.parse(b.hourBucket), getAppTz())}`;
      return `
        <div class="batch-card" style="opacity:${isReverted ? 0.55 : 1}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
            <div>
              <strong>Hour Bucket: ${esc(bucketLabel)}</strong>
              <span class="badge ${b.sealed ? '' : 'badge-accent'}" style="margin-left:6px">
                ${isReverted ? 'Reverted' : b.sealed ? 'Sealed Checkpoint' : 'Active 1-Hr Window'}
              </span>
              <span class="muted small" style="margin-left:8px">
                ${b.rawOpCount} raw edits → <strong>${b.ops.length} coalesced deltas</strong> · weight ${b.totalWeight}
              </span>
            </div>
            ${
              isReverted
                ? `<span class="badge badge-warn">Rolled back</span>`
                : `<button class="btn btn-xs btn-danger" data-revert-batch="${b.batchId}">↶ Roll Back Entire Hour</button>`
            }
          </div>
          <div class="row-list small">
            ${b.ops
              .map(
                (o) => `
                  <div class="row-item">
                    <span>${esc(o.label)}</span>
                    <span class="muted">w=${o.changeWeight}</span>
                  </div>
                `
              )
              .join('')}
          </div>
        </div>
      `;
    })
    .join('');

  body.querySelectorAll('[data-revert-batch]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const reverted = revertHourlyBatch(state, btn.dataset.revertBatch);
      if (reverted) {
        persistAndRender(`Rolled back 1-hour batch (${reverted.ops.length} coalesced ops)`);
        renderTimeMachineBody();
      }
    })
  );
}

function setupGlobalEvents() {
  document.querySelectorAll('[data-view]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.view))
  );
  document.getElementById('brand-btn').addEventListener('click', () => ctx.navigate('today'));

  document.getElementById('btn-sync-now').addEventListener('click', () => {
    if (isSyncConfigured(state.settings)) {
      ctx.pullGoogleData();
    } else {
      ctx.navigate('sync');
    }
  });

  document.getElementById('sim-date-pill').addEventListener('click', (e) => {
    e.stopPropagation();
    state.settings.useDemoDate = !state.settings.useDemoDate;
    persistAndRender(
      state.settings.useDemoDate
        ? 'Switched to 2026.06.12 scenario date'
        : `Switched to live clock (${formatYmdDot(Date.now(), getAppTz())})`,
      { skipAutoPush: true }
    );
  });

  document.getElementById('btn-theme').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    persistAndRender(null, { skipAutoPush: true });
  });

  document.getElementById('btn-quick-capture').addEventListener('click', () => openQuickCapture());
  document.getElementById('capture-input').addEventListener('input', updateCapturePreview);
  document.getElementById('capture-form').addEventListener('submit', handleQuickCaptureSubmit);

  const npDlg = document.getElementById('dlg-new-project');
  document.getElementById('btn-new-project').addEventListener('click', () => {
    document.getElementById('new-project-form').reset();
    npDlg.showModal();
    requestAnimationFrame(() => document.getElementById('np-title')?.focus());
  });
  document.getElementById('new-project-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    npDlg.close();
    const proj = await createTemplateProject({
      title: document.getElementById('np-title').value.trim(),
      category: document.getElementById('np-category').value,
      primaryTag: document.getElementById('np-tag').value.trim(),
      dueAt: document.getElementById('np-due').value || null,
      priority: document.getElementById('np-priority').value,
      summary: document.getElementById('np-summary').value.trim()
    });
    await persistAndRender(`Cloned 4-Tab Doc template for "${proj.title}"`);
    ctx.openProject(proj.id);
  });

  document.getElementById('btn-undo').addEventListener('click', () => {
    const undone = undoLastImmediate(state);
    if (undone) persistAndRender(`Undid: ${undone.label}`);
  });
  document.getElementById('btn-timemachine').addEventListener('click', openTimeMachine);
  document.getElementById('btn-force-coalesce').addEventListener('click', () => {
    const sealed = sealCurrentHourBatch(state);
    persistAndRender(sealed ? 'Sealed current 1-hour batch checkpoint' : 'No open batch to seal', {
      skipAutoPush: true
    });
    renderTimeMachineBody();
  });

  document.getElementById('btn-copy-pair-link').addEventListener('click', async () => {
    const urlInput = document.getElementById('dlg-qr')?.querySelector('#qr-target-url');
    const targetUrl = (urlInput?.value || window.location.origin + window.location.pathname).trim();
    try {
      const pairUrl = buildPairingUrl(targetUrl, state.settings.webAppUrl, state.settings.syncToken);
      await navigator.clipboard.writeText(pairUrl);
      toast('Copied phone pairing link to clipboard!');
    } catch (err) {
      toast(`Copy failed: ${err.message}`);
    }
  });

  document.querySelectorAll('[data-close-dialog]').forEach((btn) =>
    btn.addEventListener('click', () => document.getElementById(btn.dataset.closeDialog)?.close())
  );

  document.getElementById('dlg-project').addEventListener('close', () => {
    if (openWorkbenchProjectId && workbenchOpenedAtMs) {
      const dwellSec = Math.round((Date.now() - workbenchOpenedAtMs) / 1000);
      if (dwellSec >= 3) {
        const last = state.attentionLog[state.attentionLog.length - 1];
        if (last && last.projectId === openWorkbenchProjectId) {
          last.dwellSec = dwellSec;
          saveState(state);
        }
      }
    }
    openWorkbenchProjectId = null;
    workbenchOpenedAtMs = null;
    renderCurrentView();
  });

  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if ((e.altKey && e.shiftKey && e.code === 'Space') || (!isTyping && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'n')) {
      e.preventDefault();
      openQuickCapture();
      return;
    }

    if (!isTyping && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      const undone = undoLastImmediate(state);
      if (undone) persistAndRender(`Undid: ${undone.label}`);
      return;
    }

    if (isTyping) return;

    if (currentView === 'projects') {
      if (e.altKey && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const ordered = getOrderedProjects(state, getRefNowMs());
        const targetId = selectedProjectId || ordered[0]?.project.id;
        if (targetId) {
          ctx.moveProjectByDirection(targetId, e.key === 'ArrowUp' ? -1 : 1);
        }
      } else if (e.key === '[') {
        e.preventDefault();
        ctx.setZoomLevel((state.settings.zoomLevel ?? 1) - 1);
      } else if (e.key === ']') {
        e.preventDefault();
        ctx.setZoomLevel((state.settings.zoomLevel ?? 1) + 1);
      }
    }
  });
}

async function init() {
  state = (await loadState()) || createSeedState();
  // Ensure new settings fields exist for users upgrading from earlier local IndexedDB state
  state.settings = {
    timeZone: DEFAULT_TIME_ZONE,
    webAppUrl: '',
    syncToken: '',
    phoneAppUrl: '',
    autoPush: true,
    lastSyncedAt: null,
    remoteMeta: null,
    ...state.settings
  };
  repairCorruptedDates(state);

  // Handle 1-scan Phone Pairing QR (#pair=...) and immediately scrub credentials from URL bar
  const paired = parsePairingHash(window.location.hash);
  if (paired) {
    state.settings.webAppUrl = paired.webAppUrl;
    state.settings.syncToken = paired.syncToken;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    logSync(true, 'Paired via QR code / pairing link (URL hash scrubbed)');
  }

  state.tombstones = state.tombstones || {};
  await saveState(state);

  const params = new URLSearchParams(window.location.search);
  const reqView = params.get('view');
  if (reqView && ['today', 'treemap', 'projects', 'journal', 'sync'].includes(reqView)) {
    currentView = reqView;
  }

  setupGlobalEvents();
  renderChrome();
  renderCurrentView();

  if (paired) {
    toast('📱 Phone paired! Pulling live data from Google Workspace...');
    ctx.pullGoogleData();
  }

  window.addEventListener('hashchange', async () => {
    const p = parsePairingHash(window.location.hash);
    if (!p) return;
    state.settings.webAppUrl = p.webAppUrl;
    state.settings.syncToken = p.syncToken;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    await persistAndRender('📱 Phone paired! Pulling live data...', { skipAutoPush: true });
    ctx.pullGoogleData();
  });

  const shared = [params.get('capture_title'), params.get('capture_text'), params.get('capture_url')]
    .filter(Boolean)
    .join(' — ');
  if (shared || params.get('action') === 'capture') {
    openQuickCapture(shared);
  }

  setInterval(renderTimersBar, 30000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();
