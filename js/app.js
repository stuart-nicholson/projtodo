// Main ProjTodo Application Controller (with Path A Live Google Apps Script Sync)

import { clearState, loadState, saveState } from './db.js';
import {
  appendRemoteDocLog,
  buildPairingUrl,
  buildSharedHubJoinUrl,
  createRemoteProjectDoc,
  isSyncConfigured,
  issueRemoteInviteToken,
  parseJoinHubHash,
  parsePairingHash,
  pingGoogleWorkspace,
  pullFromGoogleWorkspace,
  pushHubStateToGoogleWorkspace,
  runRemoteScraperAndPull,
  syncRemoteGoogleTasks,
  syncRemoteProjectToTasks,
  updateRemoteCalendarDri,
  updateRemoteDocTab
} from './googleSync.js';
import {
  ensureHubsInitialized,
  getAllHubs,
  getConfiguredHubs,
  getDriCycleList,
  getEffectiveProjectPrefs,
  getHubById,
  getPersonalHub,
  getSharedHubs,
  getUserDisplayName,
  isDriMine,
  isHubConfigured,
  isSharedItem,
  PERSONAL_HUB_ID
} from './hubs.js';
import { rankBetween } from './lexorank.js';
import { renderQrSvg } from './qrcode.js';
import { parseQuickCapture, routeCrossDocLines, runJournalRouter } from './router.js';
import { computeNextPeriodicDue } from './schedule.js';
import { computeTextDiffMagnitude, DEFAULT_CATEGORIES, getCategoryMap, WEIGHT_PRESETS } from './scoring.js';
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
let activeQrContext = null; // { mode: 'pair' | 'join', label?, webAppUrl, syncToken }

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

function recordTombstone(type, id, hubId = PERSONAL_HUB_ID) {
  const hid = hubId || PERSONAL_HUB_ID;
  const nowIso = new Date().toISOString();
  state.tombstonesByHub = state.tombstonesByHub || {};
  state.tombstonesByHub[hid] = state.tombstonesByHub[hid] || {};
  state.tombstonesByHub[hid][type] = state.tombstonesByHub[hid][type] || {};
  state.tombstonesByHub[hid][type][id] = nowIso;
  if (hid === PERSONAL_HUB_ID) {
    state.tombstones = state.tombstones || {};
    state.tombstones[type] = state.tombstones[type] || {};
    state.tombstones[type][id] = nowIso;
  }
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
  const configuredHubs = getConfiguredHubs(state);
  if (syncStatus.busy) {
    syncDot.textContent = '⟳';
    syncDot.style.color = 'var(--accent)';
    syncLbl.textContent = 'Syncing...';
  } else if (configuredHubs.length > 1) {
    syncDot.textContent = '●';
    syncDot.style.color = 'var(--success)';
    syncLbl.textContent = `${configuredHubs.length} Hubs`;
  } else if (configuredHubs.length === 1) {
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

function replaceHubSlice(existingList, hubId, incomingList) {
  const kept = (existingList || []).filter((item) => (item.hubId || PERSONAL_HUB_ID) !== hubId);
  const tagged = (incomingList || []).map((item) => ({ ...item, hubId }));
  return [...kept, ...tagged];
}

function applyHubPulledData(hub, data) {
  if (!data || !hub) return;
  const hubId = hub.id || PERSONAL_HUB_ID;
  const isPersonal = hubId === PERSONAL_HUB_ID;

  if (Array.isArray(data.categories) && data.categories.length > 0) {
    // Merge categories across hubs without duplicate names
    const merged = replaceHubSlice(state.categories, hubId, data.categories);
    const seenNames = new Set();
    state.categories = merged.filter((c) => {
      const k = String(c.name || '').toLowerCase();
      if (!k || seenNames.has(k)) return false;
      seenNames.add(k);
      return true;
    });
  }

  if (Array.isArray(data.projects)) state.projects = replaceHubSlice(state.projects, hubId, data.projects);
  if (Array.isArray(data.tasks)) state.tasks = replaceHubSlice(state.tasks, hubId, data.tasks);
  if (Array.isArray(data.pantryItems)) state.pantryItems = replaceHubSlice(state.pantryItems, hubId, data.pantryItems);
  if (Array.isArray(data.periodicTasks)) state.periodicTasks = replaceHubSlice(state.periodicTasks, hubId, data.periodicTasks);
  if (Array.isArray(data.completionsLog)) state.completionsLog = replaceHubSlice(state.completionsLog, hubId, data.completionsLog);
  if (Array.isArray(data.changeLog)) state.changeLog = replaceHubSlice(state.changeLog, hubId, data.changeLog);

  if (Array.isArray(data.calendarEvents)) {
    const mergedCal = replaceHubSlice(state.calendarEvents, hubId, data.calendarEvents);
    const seenEv = new Set();
    state.calendarEvents = mergedCal.filter((ev) => {
      if (seenEv.has(ev.id)) return false;
      seenEv.add(ev.id);
      return true;
    });
  }

  // Strictly personal collections hydrate ONLY from Personal Hub
  if (isPersonal) {
    if (Array.isArray(data.nags)) state.nags = data.nags;
    if (Array.isArray(data.flaggedEmails)) state.flaggedEmails = data.flaggedEmails;
    if (Array.isArray(data.friends)) state.friends = data.friends;
    if (Array.isArray(data.attentionLog)) state.attentionLog = data.attentionLog;
    if (Array.isArray(data.ideaBins)) state.ideaBins = data.ideaBins;
    if (Array.isArray(data.routedBlocks)) state.routedBlocks = data.routedBlocks;
    if (typeof data.journalText === 'string') state.journalText = data.journalText;
    if (Array.isArray(data.userProjectPrefs)) {
      state.userProjectPrefs = state.userProjectPrefs || {};
      data.userProjectPrefs.forEach((p) => {
        if (p.projectId) state.userProjectPrefs[p.projectId] = p;
      });
    }
  }

  hub.lastSyncedAt = data.syncedAt || new Date().toISOString();
  state.settings.useDemoDate = false;
  state.settings.lastSyncedAt = hub.lastSyncedAt;

  if (!Array.isArray(state.categories) || state.categories.length === 0) {
    const nowIso = new Date().toISOString();
    state.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, hubId: PERSONAL_HUB_ID, updatedAt: nowIso }));
  }
  repairCorruptedDates(state);
}

function applyPulledData(data) {
  applyHubPulledData(getPersonalHub(state), data);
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

  // --- Path A Federated Multi-Hub Google Sync Actions ---

  async testHubConnection(hubId = PERSONAL_HUB_ID) {
    const hub = getHubById(state, hubId);
    if (!isHubConfigured(hub)) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const info = await pingGoogleWorkspace(hub.webAppUrl, hub.syncToken);
      hub.remoteMeta = info;
      if (hub.id === PERSONAL_HUB_ID) state.settings.remoteMeta = info;
      logSync(true, `[${hub.label}] Connected to "${info.sheetName}" as ${info.actorName || 'Owner'}`);
      toast(`✓ [${hub.label}] Connected to "${info.sheetName}"`);
    } catch (err) {
      logSync(false, `[${hub.label}] Ping failed: ${err.message}`);
      toast(`[${hub.label}] Sync error: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async testGoogleConnection() {
    return ctx.testHubConnection(PERSONAL_HUB_ID);
  },

  async pullSingleHub(hubId) {
    const hub = getHubById(state, hubId);
    if (!isHubConfigured(hub)) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const data = await pullFromGoogleWorkspace(hub.webAppUrl, hub.syncToken, {
        timeZone: getAppTz(),
        myDriName: getUserDisplayName(state)
      });
      applyHubPulledData(hub, data);
      logSync(true, `[${hub.label}] Pulled ${data.projects?.length || 0} proj, ${data.tasks?.length || 0} tasks`);
      toast(`↓ Pulled [${hub.label}]`);
    } catch (err) {
      logSync(false, `[${hub.label}] Pull failed: ${err.message}`);
      toast(`[${hub.label}] Pull error: ${err.message}`);
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async pullGoogleData() {
    const hubs = getConfiguredHubs(state);
    if (hubs.length === 0) {
      ctx.navigate('sync');
      return;
    }
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    let okCount = 0;
    try {
      for (const hub of hubs) {
        try {
          const data = await pullFromGoogleWorkspace(hub.webAppUrl, hub.syncToken, {
            timeZone: getAppTz(),
            myDriName: getUserDisplayName(state)
          });
          applyHubPulledData(hub, data);
          okCount++;
          logSync(
            true,
            `[${hub.label}] Pulled ${data.projects?.length || 0} proj, ${data.tasks?.length || 0} tasks, ${data.calendarEvents?.length || 0} cal`
          );
        } catch (err) {
          logSync(false, `[${hub.label}] Pull failed: ${err.message}`);
        }
      }
      toast(
        okCount === hubs.length
          ? `↓ Pulled ${okCount} connected Hub${okCount === 1 ? '' : 's'}`
          : `↓ Pulled ${okCount}/${hubs.length} Hubs (check Sync log)`
      );
    } finally {
      syncStatus.busy = false;
      await persistAndRender(null, { skipAutoPush: true });
    }
  },

  async pushGoogleData({ pushJournal = false, silent = false } = {}) {
    const hubs = getConfiguredHubs(state);
    if (hubs.length === 0) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    let okCount = 0;
    try {
      for (const hub of hubs) {
        try {
          const res = await pushHubStateToGoogleWorkspace(hub, state, {
            pushJournal: pushJournal && hub.id === PERSONAL_HUB_ID
          });
          hub.lastSyncedAt = res.syncedAt || new Date().toISOString();
          state.settings.lastSyncedAt = hub.lastSyncedAt;
          okCount++;
          logSync(true, `[${hub.label}] Pushed scoped state to Sheets`);
        } catch (err) {
          logSync(false, `[${hub.label}] Push failed: ${err.message}`);
          if (!silent) toast(`[${hub.label}] Push error: ${err.message}`);
        }
      }
      if (!silent && okCount > 0) {
        toast(`↑ Pushed to ${okCount} Google Hub${okCount === 1 ? '' : 's'}`);
      }
    } finally {
      syncStatus.busy = false;
      state.tombstones = state.tombstones || {};
      await saveState(state);
      renderChrome();
      if (currentView === 'sync') renderCurrentView();
    }
  },

  async addSharedHub({ label, webAppUrl, syncToken }) {
    const hubs = ensureHubsInitialized(state);
    const cleanUrl = webAppUrl.trim();
    const existing = hubs.find((h) => h.id !== PERSONAL_HUB_ID && h.webAppUrl === cleanUrl);
    let hub;
    if (existing) {
      existing.label = label;
      existing.syncToken = syncToken.trim();
      hub = existing;
    } else {
      hub = {
        id: `hub_${Date.now().toString(36)}`,
        label,
        scope: 'shared',
        webAppUrl: cleanUrl,
        syncToken: syncToken.trim(),
        lastSyncedAt: null,
        remoteMeta: null
      };
      hubs.push(hub);
    }
    await persistAndRender(`Connected Shared Hub "${hub.label}"`, { skipAutoPush: true });
    await ctx.testHubConnection(hub.id);
    await ctx.pullSingleHub(hub.id);
  },

  removeSharedHub(hubId) {
    const hub = getHubById(state, hubId);
    if (!hub || hub.id === PERSONAL_HUB_ID) return;
    if (!confirm(`Disconnect Shared Hub "${hub.label}" from this device? (Its Google Sheet & Docs remain untouched in Drive.)`)) {
      return;
    }
    state.settings.hubs = state.settings.hubs.filter((h) => h.id !== hubId);
    // Remove locally cached items belonging to the disconnected hub
    state.projects = state.projects.filter((p) => p.hubId !== hubId);
    state.tasks = state.tasks.filter((t) => t.hubId !== hubId);
    state.pantryItems = state.pantryItems.filter((p) => p.hubId !== hubId);
    state.periodicTasks = state.periodicTasks.filter((p) => p.hubId !== hubId);
    state.calendarEvents = state.calendarEvents.filter((e) => e.hubId !== hubId);
    persistAndRender(`Disconnected Shared Hub "${hub.label}"`, { skipAutoPush: true });
  },

  async openSharedHubInviteQr(hubId) {
    const hub = getHubById(state, hubId);
    if (!hub || hub.id === PERSONAL_HUB_ID || !isHubConfigured(hub)) {
      toast('Configure the Shared Hub first');
      return;
    }
    const collabName = prompt(
      `Collaborator's name for "${hub.label}" (e.g. Alex)?\nWe'll mint a dedicated, revocable collaborator token for them:`,
      state.settings.userProfile?.collaborators?.[0] || 'Partner'
    );
    if (collabName === null) return;

    let inviteToken = hub.syncToken;
    try {
      toast(`Minting collaborator token for ${collabName.trim() || 'Collaborator'}...`);
      const res = await issueRemoteInviteToken(hub.webAppUrl, hub.syncToken, collabName.trim() || 'Collaborator');
      if (res.invite?.token) {
        inviteToken = res.invite.token;
        logSync(true, `[${hub.label}] Issued collaborator invite token for "${res.invite.name}"`);
      }
    } catch (err) {
      logSync(false, `[${hub.label}] Token mint note: ${err.message} (using hub token)`);
      toast(`Using hub token (${err.message})`);
    }

    activeQrContext = {
      mode: 'join',
      label: hub.label,
      collaboratorName: collabName.trim() || 'Collaborator',
      webAppUrl: hub.webAppUrl,
      syncToken: inviteToken
    };
    const dlg = document.getElementById('dlg-qr');
    renderQrModalBody();
    if (!dlg.open) dlg.showModal();
  },

  async runGoogleScraper() {
    const personal = getPersonalHub(state);
    if (!isHubConfigured(personal)) return;
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      const res = await runRemoteScraperAndPull(personal.webAppUrl, personal.syncToken, {
        journalMode: state.settings.journalRouteMode || 'stamp',
        timeZone: getAppTz()
      });
      if (res.data) applyHubPulledData(personal, res.data);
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
    const personal = getPersonalHub(state);
    if (!isHubConfigured(personal)) {
      toast('Configure Personal Hub Google Sync first');
      return;
    }
    syncStatus.busy = true;
    renderChrome();
    if (currentView === 'sync') renderCurrentView();
    try {
      await pushHubStateToGoogleWorkspace(personal, state);
      const res = await syncRemoteGoogleTasks(personal.webAppUrl, personal.syncToken);
      if (res.data) applyHubPulledData(personal, res.data);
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
    const proj = state.projects.find((p) => p.id === projectId);
    const hub = getHubById(state, proj?.hubId || PERSONAL_HUB_ID);
    if (!isHubConfigured(hub)) {
      toast('Connect Google Sync in the COTS Sync tab to sync checklists to Google Tasks');
      return;
    }
    try {
      toast('Syncing project milestones with Google Tasks...');
      await pushHubStateToGoogleWorkspace(hub, state);
      const res = await syncRemoteProjectToTasks(hub.webAppUrl, hub.syncToken, projectId);
      if (res.data) applyHubPulledData(hub, res.data);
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
    const personal = getPersonalHub(state);
    if (!isHubConfigured(personal)) {
      toast('Save your Personal Hub Web App URL and SYNC_TOKEN first');
      return;
    }
    activeQrContext = {
      mode: 'pair',
      label: personal.label,
      webAppUrl: personal.webAppUrl,
      syncToken: personal.syncToken
    };
    const dlg = document.getElementById('dlg-qr');
    renderQrModalBody();
    if (!dlg.open) dlg.showModal();
  },

  openCategoriesManager() {
    const dlg = document.getElementById('dlg-categories');
    renderCategoriesModalBody();
    if (!dlg.open) dlg.showModal();
    requestAnimationFrame(() => dlg.querySelector('#cat-new-name')?.focus());
  },

  addCategory(name, color) {
    const clean = name.trim();
    if (!clean) return;
    if ((state.categories || []).some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      toast(`Category "${clean}" already exists`);
      return;
    }
    const maxOrder = (state.categories || []).reduce((m, c) => Math.max(m, c.sortOrder || 0), 0);
    const cat = {
      id: `CAT_${Date.now()}`,
      name: clean,
      color: color || '#2563eb',
      sortOrder: maxOrder + 1,
      updatedAt: new Date().toISOString()
    };
    state.categories.push(cat);
    recordMutation(state, {
      entityType: 'category',
      entityId: cat.id,
      field: '__create__',
      oldVal: null,
      newVal: cat,
      changeWeight: 0,
      label: `Added category "${clean}"`,
      timestamp: getRefIso()
    });
    persistAndRender(`Added category "${clean}"`);
  },

  updateCategory(catId, { name, color }) {
    const cat = (state.categories || []).find((c) => c.id === catId);
    if (!cat) return;
    const nowIso = new Date().toISOString();

    if (typeof name === 'string') {
      const clean = name.trim();
      if (!clean || clean === cat.name) {
        if (color && color !== cat.color) {
          const oldColor = cat.color;
          cat.color = color;
          cat.updatedAt = nowIso;
          recordMutation(state, {
            entityType: 'category',
            entityId: cat.id,
            field: 'color',
            oldVal: oldColor,
            newVal: color,
            changeWeight: 0,
            label: `Recolored category "${cat.name}"`,
            timestamp: getRefIso()
          });
          persistAndRender(`Updated color for "${cat.name}"`);
        }
        return;
      }
      if (state.categories.some((c) => c.id !== catId && c.name.toLowerCase() === clean.toLowerCase())) {
        toast(`Category "${clean}" already exists`);
        return;
      }
      const oldName = cat.name;
      cat.name = clean;
      cat.updatedAt = nowIso;

      // Cascade rename to all projects & idea bins using oldName
      state.projects.forEach((p) => {
        if (p.category === oldName) {
          p.category = clean;
          p.updatedAt = nowIso;
          if (p.tabs?.Summary) {
            p.tabs.Summary = p.tabs.Summary.replace(/^Category:\s*.+$/im, `Category: ${clean}`);
          }
        }
      });
      state.ideaBins.forEach((b) => {
        if (b.suggestedCategory === oldName) {
          b.suggestedCategory = clean;
          b.updatedAt = nowIso;
        }
      });

      recordMutation(state, {
        entityType: 'category',
        entityId: cat.id,
        field: 'name',
        oldVal: oldName,
        newVal: clean,
        changeWeight: 0,
        label: `Renamed category "${oldName}" → "${clean}"`,
        timestamp: getRefIso()
      });
      persistAndRender(`Renamed category "${oldName}" → "${clean}"`);
      return;
    }

    if (color && color !== cat.color) {
      const oldColor = cat.color;
      cat.color = color;
      cat.updatedAt = nowIso;
      recordMutation(state, {
        entityType: 'category',
        entityId: cat.id,
        field: 'color',
        oldVal: oldColor,
        newVal: color,
        changeWeight: 0,
        label: `Recolored category "${cat.name}"`,
        timestamp: getRefIso()
      });
      persistAndRender(`Updated color for "${cat.name}"`);
    }
  },

  deleteCategory(catId) {
    if ((state.categories || []).length <= 1) {
      toast('Keep at least one category');
      return;
    }
    const idx = state.categories.findIndex((c) => c.id === catId);
    if (idx < 0) return;
    const cat = state.categories[idx];
    const remaining = state.categories.filter((c) => c.id !== catId);
    const fallbackName = remaining[0].name;
    const affected = state.projects.filter((p) => p.category === cat.name);

    if (affected.length > 0) {
      const ok = confirm(
        `"${cat.name}" is used by ${affected.length} project(s). Delete it and reassign them to "${fallbackName}"?`
      );
      if (!ok) return;
      const nowIso = new Date().toISOString();
      affected.forEach((p) => {
        p.category = fallbackName;
        p.updatedAt = nowIso;
      });
    }

    state.categories.splice(idx, 1);
    recordTombstone('category', cat.id);
    recordMutation(state, {
      entityType: 'category',
      entityId: cat.id,
      field: '__delete__',
      oldVal: cat,
      newVal: null,
      changeWeight: 0,
      label: `Deleted category "${cat.name}"`,
      timestamp: getRefIso()
    });
    persistAndRender(
      affected.length > 0
        ? `Deleted "${cat.name}" (reassigned ${affected.length} project(s) → ${fallbackName})`
        : `Deleted category "${cat.name}"`
    );
  },

  changeProjectCategory(projectId, newCategory) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj || !newCategory || proj.category === newCategory) return;
    const oldCat = proj.category;
    proj.category = newCategory;
    proj.updatedAt = new Date().toISOString();
    if (proj.tabs?.Summary) {
      proj.tabs.Summary = /^Category:/im.test(proj.tabs.Summary)
        ? proj.tabs.Summary.replace(/^Category:\s*.+$/im, `Category: ${newCategory}`)
        : `Category: ${newCategory}\n${proj.tabs.Summary}`;
    }
    recordMutation(state, {
      entityType: 'project',
      entityId: proj.id,
      projectId: proj.id,
      field: 'category',
      oldVal: oldCat,
      newVal: newCategory,
      changeWeight: 0.25,
      label: `Moved "${proj.title}" category ${oldCat} → ${newCategory}`,
      timestamp: getRefIso()
    });
    persistAndRender(`Changed category → ${newCategory}`);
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

    // Push directly into real Google Doc tab on this project's owning Hub if connected!
    const hub = getHubById(state, proj.hubId || PERSONAL_HUB_ID);
    if (isHubConfigured(hub) && proj.docId) {
      updateRemoteDocTab(hub.webAppUrl, hub.syncToken, {
        docId: proj.docId,
        projectId: proj.id,
        tabName,
        text: proj.tabs[tabName]
      })
        .then(() => logSync(true, `[${hub.label}] Synced [${tabName}] tab to "${proj.title}"`))
        .catch((err) => logSync(false, `[${hub.label}] Doc tab push failed: ${err.message}`));
    }
  },

  appendSharedProjectLog(projectId, entryText) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj || !entryText) return;
    const actor = getUserDisplayName(state);
    const dateDot = formatYmdDot(getRefNowMs(), getAppTz());
    const oldLog = proj.tabs?.Log || '';
    const block = `--- ${dateDot} · ${actor} ---\n${entryText.trim()}`;
    proj.tabs = proj.tabs || {};
    proj.tabs.Log = oldLog ? `${oldLog}\n\n${block}` : block;
    proj.updatedBy = actor;
    proj.updatedAt = new Date().toISOString();

    recordMutation(state, {
      entityType: 'project',
      entityId: projectId,
      projectId,
      field: 'tab:Log',
      oldVal: oldLog,
      newVal: proj.tabs.Log,
      changeWeight: 1.2,
      label: `${actor} appended to ${proj.title} [Log]`,
      timestamp: getRefIso()
    });
    persistAndRender(`Appended note to "${proj.title}" Log`);

    const hub = getHubById(state, proj.hubId || PERSONAL_HUB_ID);
    if (isHubConfigured(hub) && proj.docId) {
      appendRemoteDocLog(hub.webAppUrl, hub.syncToken, {
        docId: proj.docId,
        projectId: proj.id,
        entryText,
        actorName: actor
      })
        .then(() => logSync(true, `[${hub.label}] Appended safe Log entry to "${proj.title}"`))
        .catch((err) => logSync(false, `[${hub.label}] Append Log failed: ${err.message}`));
    }
  },

  cycleTaskAssignee(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const cycle = ['Unassigned', ...getDriCycleList(state).filter((x) => x !== 'Unassigned')];
    const oldVal = task.assignee || 'Unassigned';
    const nextVal = cycle[(cycle.indexOf(oldVal) + 1) % cycle.length];
    task.assignee = nextVal === 'Unassigned' ? '' : nextVal;
    task.updatedBy = getUserDisplayName(state);
    task.updatedAt = new Date().toISOString();
    recordMutation(state, {
      entityType: 'task',
      entityId: task.id,
      projectId: task.projectId,
      field: 'assignee',
      oldVal,
      newVal: task.assignee,
      changeWeight: 0.2,
      label: `Assigned "${task.title}" → ${nextVal}`,
      timestamp: getRefIso()
    });
    persistAndRender(`Assigned "${task.title}" → ${nextVal}`);
  },

  moveProjectToHub(projectId, targetHubId) {
    const proj = state.projects.find((p) => p.id === projectId);
    if (!proj) return;
    const oldHubId = proj.hubId || PERSONAL_HUB_ID;
    const newHubId = targetHubId || PERSONAL_HUB_ID;
    if (oldHubId === newHubId) return;

    const targetHub = getHubById(state, newHubId);
    const nowIso = new Date().toISOString();
    // Tombstone in old hub so it doesn't stay duplicated across both Sheets
    recordTombstone('project', proj.id, oldHubId);
    proj.hubId = newHubId;
    proj.updatedBy = getUserDisplayName(state);
    proj.updatedAt = nowIso;

    // Move all child tasks to target hub too
    state.tasks
      .filter((t) => t.projectId === projectId)
      .forEach((t) => {
        recordTombstone('task', t.id, oldHubId);
        t.hubId = newHubId;
        t.updatedAt = nowIso;
      });

    persistAndRender(`Moved "${proj.title}" → ${targetHub.label}`);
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
      hubId: proj.hubId || PERSONAL_HUB_ID,
      projectId,
      title,
      status: 'todo',
      activeMin,
      passiveMin: executionMode === 'async_trigger' ? passiveMin : 0,
      executionMode,
      dueAt: null,
      lexorank: maxRank + 1000,
      assignee: '',
      updatedBy: getUserDisplayName(state),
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
        hubId: task.hubId || PERSONAL_HUB_ID,
        itemId: task.id,
        itemTitle: task.title,
        projectId: task.projectId,
        category: 'Task',
        completedAt: getRefIso(),
        source: 'app',
        completedBy: getUserDisplayName(state)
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
    const order = getDriCycleList(state);
    const oldVal = ev[field] || 'Unassigned';
    const curIdx = order.findIndex((x) => x.toLowerCase() === String(oldVal).toLowerCase());
    const nextVal = order[(curIdx + 1) % order.length];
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
    const mine = isDriMine(nextVal, state);
    const alarmNote = mine
      ? field === 'pickupDri'
        ? ' (Scheduled companion before-end pickup alarm!)'
        : ' (Scheduled before-start alarm!)'
      : ' (No alarm on your device)';
    persistAndRender(`${ev.title}: ${field === 'dropoffDri' ? 'Dropoff' : 'Pickup'} → ${nextVal}${alarmNote}`, {
      skipAutoPush: true
    });

    const hub = getHubById(state, ev.hubId || PERSONAL_HUB_ID);
    if (isHubConfigured(hub) && !ev.id.startsWith('CAL-')) {
      updateRemoteCalendarDri(hub.webAppUrl, hub.syncToken, {
        eventId: ev.id,
        dropoffDri: ev.dropoffDri,
        pickupDri: ev.pickupDri
      })
        .then(() => logSync(true, `[${hub.label}] Updated Google Calendar DRI & companion alarm for "${ev.title}"`))
        .catch((err) => logSync(false, `[${hub.label}] Calendar DRI update failed: ${err.message}`));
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
    const shared = isSharedItem(src);
    const nowIso = new Date().toISOString();
    const preset = state.settings.scorePreset;

    const setPrefOrProj = (field, newVal, label) => {
      if (shared) {
        // Save per-user ordering privately in Personal Hub User_Project_Prefs!
        state.userProjectPrefs = state.userProjectPrefs || {};
        const prevPref = state.userProjectPrefs[src.id] || { projectId: src.id };
        const oldVal = prevPref[field] ?? src[field];
        state.userProjectPrefs[src.id] = { ...prevPref, projectId: src.id, [field]: newVal, updatedAt: nowIso };
        recordMutation(state, {
          entityType: 'pref',
          entityId: src.id,
          projectId: src.id,
          field,
          oldVal,
          newVal,
          changeWeight: 0,
          label: `${label} (personal order)`,
          timestamp: getRefIso()
        });
      } else {
        const oldVal = src[field];
        src[field] = newVal;
        src.updatedAt = nowIso;
        recordMutation(state, {
          entityType: 'project',
          entityId: src.id,
          projectId: src.id,
          field,
          oldVal,
          newVal,
          changeWeight: 0.25,
          label,
          timestamp: getRefIso()
        });
      }
    };

    if (preset === 'manual') {
      const prevRank = toIdx > 0 ? getEffectiveProjectPrefs(ordered[toIdx - 1].project, state).lexorank : null;
      const nextRank = getEffectiveProjectPrefs(ordered[toIdx].project, state).lexorank;
      setPrefOrProj('lexorank', rankBetween(prevRank, nextRank), `Reordered "${src.title}"`);
    } else {
      const aboveScore = toIdx > 0 ? ordered[toIdx - 1].metrics.score : Math.min(1, ordered[0].metrics.score + 0.08);
      const belowScore = ordered[toIdx].metrics.score;
      const desiredScore = (aboveScore + belowScore) / 2;
      const currentScore = ordered[fromIdx].metrics.score;
      const wM = WEIGHT_PRESETS[preset]?.m || 0.25;
      const deltaBoost = (desiredScore - currentScore) / Math.max(0.1, wM);
      const oldBoost = getEffectiveProjectPrefs(src, state).manualBoost || 0;
      const newBoost = Number(Math.max(-0.5, Math.min(0.8, oldBoost + deltaBoost)).toFixed(3));
      setPrefOrProj('manualBoost', newBoost, `Adjusted priority boost for "${src.title}"`);
    }
    selectedProjectId = src.id;
    persistAndRender(`Moved "${src.title}"${shared ? ' (saved to your Personal Focus order)' : ''}`);
  },

  moveProjectByDirection(projectId, delta) {
    const ordered = getOrderedProjects(state, getRefNowMs());
    const idx = ordered.findIndex((o) => o.project.id === projectId);
    if (idx < 0) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= ordered.length) return;

    const src = ordered[idx].project;
    const shared = isSharedItem(src);
    const nowIso = new Date().toISOString();
    const preset = state.settings.scorePreset;

    const setPrefOrProj = (field, newVal, label) => {
      if (shared) {
        state.userProjectPrefs = state.userProjectPrefs || {};
        const prevPref = state.userProjectPrefs[src.id] || { projectId: src.id };
        const oldVal = prevPref[field] ?? src[field];
        state.userProjectPrefs[src.id] = { ...prevPref, projectId: src.id, [field]: newVal, updatedAt: nowIso };
        recordMutation(state, {
          entityType: 'pref',
          entityId: src.id,
          projectId: src.id,
          field,
          oldVal,
          newVal,
          changeWeight: 0,
          label: `${label} (personal order)`,
          timestamp: getRefIso()
        });
      } else {
        const oldVal = src[field];
        src[field] = newVal;
        src.updatedAt = nowIso;
        recordMutation(state, {
          entityType: 'project',
          entityId: src.id,
          projectId: src.id,
          field,
          oldVal,
          newVal,
          changeWeight: 0.25,
          label,
          timestamp: getRefIso()
        });
      }
    };

    if (preset === 'manual') {
      const prevRank =
        delta < 0
          ? targetIdx > 0
            ? getEffectiveProjectPrefs(ordered[targetIdx - 1].project, state).lexorank
            : null
          : getEffectiveProjectPrefs(ordered[targetIdx].project, state).lexorank;
      const nextRank =
        delta < 0
          ? getEffectiveProjectPrefs(ordered[targetIdx].project, state).lexorank
          : targetIdx + 1 < ordered.length
          ? getEffectiveProjectPrefs(ordered[targetIdx + 1].project, state).lexorank
          : null;
      setPrefOrProj('lexorank', rankBetween(prevRank, nextRank), `Moved "${src.title}" ${delta < 0 ? 'up' : 'down'}`);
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
      const oldBoost = getEffectiveProjectPrefs(src, state).manualBoost || 0;
      const newBoost = Number(Math.max(-0.5, Math.min(0.8, oldBoost + deltaBoost)).toFixed(3));
      setPrefOrProj('manualBoost', newBoost, `Boosted "${src.title}" ${delta < 0 ? 'up' : 'down'}`);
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
    const savedHubs = JSON.parse(JSON.stringify(state.settings.hubs || []));
    const savedProfile = JSON.parse(JSON.stringify(state.settings.userProfile || { displayName: 'Me', collaborators: ['Partner'] }));
    const savedUrl = state.settings.webAppUrl || '';
    const savedToken = state.settings.syncToken || '';
    await clearState();
    state = createSeedState();
    state.settings.hubs = savedHubs;
    state.settings.userProfile = savedProfile;
    state.settings.webAppUrl = savedUrl;
    state.settings.syncToken = savedToken;
    ensureHubsInitialized(state);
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

async function createTemplateProject({ title, category, primaryTag, dueAt, priority, summary, initialLog = '', hubId = PERSONAL_HUB_ID }) {
  const targetHubId = hubId || PERSONAL_HUB_ID;
  const targetHub = getHubById(state, targetHubId);

  // If the selected Hub is connected to Google Workspace, clone its REAL 4-tab template in Drive!
  if (isHubConfigured(targetHub)) {
    try {
      toast(`Cloning Project_Template in [${targetHub.label}] Drive for "${title}"...`);
      const remoteProj = await createRemoteProjectDoc(targetHub.webAppUrl, targetHub.syncToken, {
        title,
        category,
        primaryTag,
        dueAt,
        priority,
        summary,
        initialLog
      });
      remoteProj.hubId = targetHub.id;
      state.projects.unshift(remoteProj);
      logSync(true, `[${targetHub.label}] Cloned live Google Doc for "${remoteProj.title}"`);
      return remoteProj;
    } catch (err) {
      logSync(false, `[${targetHub.label}] Remote clone failed (created locally): ${err.message}`);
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
  const actor = getUserDisplayName(state);
  const project = {
    id,
    hubId: targetHubId,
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
    ownerId: actor,
    updatedBy: actor,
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

function renderCategoriesModalBody() {
  const body = document.getElementById('categories-modal-body');
  const cats = (state.categories || []).slice().sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99));
  const palette = ['#0d9488', '#ea580c', '#e11d48', '#16a34a', '#0284c7', '#9333ea', '#ca8a04', '#475569'];
  const usedColors = new Set(cats.map((c) => (c.color || '').toLowerCase()));
  const nextColor = palette.find((col) => !usedColors.has(col)) || '#0d9488';

  body.innerHTML = `
    <form id="cat-add-form" style="display:flex;gap:8px;align-items:center;margin-bottom:14px">
      <input
        type="color"
        id="cat-new-color"
        value="${nextColor}"
        title="Pick category color"
        style="width:38px;height:36px;padding:2px;border-radius:8px;border:1px solid var(--border);background:var(--bg-input);cursor:pointer"
      />
      <input
        type="text"
        id="cat-new-name"
        class="input"
        style="flex:1"
        required
        placeholder="New category name (e.g. Finance, Health, Garden)..."
      />
      <button type="submit" class="btn btn-primary btn-sm">+ Add</button>
    </form>

    <div class="row-list">
      ${cats
        .map((c) => {
          const count = state.projects.filter((p) => p.category === c.name).length;
          return `
            <div class="row-item">
              <div class="row-main" style="flex:1">
                <input
                  type="color"
                  value="${esc(c.color || '#2563eb')}"
                  data-cat-color="${c.id}"
                  title="Change color for ${esc(c.name)}"
                  style="width:32px;height:30px;padding:2px;border-radius:6px;border:1px solid var(--border);background:var(--bg-input);cursor:pointer;flex:0 0 auto"
                />
                <input
                  type="text"
                  class="input"
                  value="${esc(c.name)}"
                  data-cat-name="${c.id}"
                  aria-label="Category name"
                  style="flex:1;padding:4px 8px"
                />
              </div>
              <div class="toolbar-group">
                <span class="badge">${count} proj</span>
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  data-cat-delete="${c.id}"
                  title="Delete category"
                  ${cats.length <= 1 ? 'disabled' : ''}
                >✕</button>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  body.querySelector('#cat-add-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const nameInp = body.querySelector('#cat-new-name');
    const colInp = body.querySelector('#cat-new-color');
    ctx.addCategory(nameInp.value, colInp.value);
    renderCategoriesModalBody();
    requestAnimationFrame(() => body.querySelector('#cat-new-name')?.focus());
  });

  body.querySelectorAll('[data-cat-color]').forEach((inp) =>
    inp.addEventListener('change', () => {
      ctx.updateCategory(inp.dataset.catColor, { color: inp.value });
      renderCategoriesModalBody();
    })
  );

  body.querySelectorAll('[data-cat-name]').forEach((inp) =>
    inp.addEventListener('change', () => {
      ctx.updateCategory(inp.dataset.catName, { name: inp.value });
      renderCategoriesModalBody();
    })
  );

  body.querySelectorAll('[data-cat-delete]').forEach((btn) =>
    btn.addEventListener('click', () => {
      ctx.deleteCategory(btn.dataset.catDelete);
      renderCategoriesModalBody();
    })
  );
}

function buildActiveQrUrl(targetUrl) {
  const personal = getPersonalHub(state);
  const q = activeQrContext || {
    mode: 'pair',
    label: personal.label,
    webAppUrl: personal.webAppUrl,
    syncToken: personal.syncToken
  };
  if (q.mode === 'join') {
    return buildSharedHubJoinUrl(targetUrl, {
      label: q.label,
      webAppUrl: q.webAppUrl,
      syncToken: q.syncToken
    });
  }
  return buildPairingUrl(targetUrl, q.webAppUrl, q.syncToken);
}

function renderQrModalBody() {
  const body = document.getElementById('qr-modal-body');
  const titleEl = document.getElementById('dlg-qr-title');
  const currentUrl = window.location.origin + window.location.pathname;
  const defaultTarget = state.settings.phoneAppUrl || currentUrl;
  const isJoin = activeQrContext?.mode === 'join';

  if (titleEl) {
    titleEl.textContent = isJoin
      ? `👥 Invite Collaborator to "${activeQrContext.label}"`
      : '📱 Phone Quick-Pairing QR Code (Personal Hub)';
  }

  body.innerHTML = `
    <div class="form-grid">
      ${
        isJoin
          ? `<div class="row-item ramp-calm small"><span>Scanning this QR adds <strong>ONLY</strong> the Shared Hub <strong>${esc(activeQrContext.label)}</strong>${activeQrContext.collaboratorName ? ` (for ${esc(activeQrContext.collaboratorName)})` : ''} — your Personal Hub stays completely private!</span></div>`
          : ''
      }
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
      const pairUrl = buildActiveQrUrl(targetUrl);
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
      const reverted = revertHourlyBatch(state, btn.dataset.revertBatch, getUserDisplayName(state));
      if (reverted) {
        persistAndRender(`Rolled back your 1-hour batch (${reverted.ops.length} coalesced ops)`);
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
    // Dynamically populate Hub & Category selects
    const hubSelect = document.getElementById('np-hub');
    if (hubSelect) {
      const hubs = getAllHubs(state);
      hubSelect.innerHTML = hubs
        .map((h) => `<option value="${esc(h.id)}">${h.id === PERSONAL_HUB_ID ? '🔒 ' : '👥 '}${esc(h.label)}</option>`)
        .join('');
    }
    const catSelect = document.getElementById('np-category');
    if (catSelect) {
      const names = Object.keys(getCategoryMap(state));
      catSelect.innerHTML = names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    }
    npDlg.showModal();
    requestAnimationFrame(() => document.getElementById('np-title')?.focus());
  });
  document.getElementById('new-project-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    npDlg.close();
    const proj = await createTemplateProject({
      hubId: document.getElementById('np-hub')?.value || PERSONAL_HUB_ID,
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
      const pairUrl = buildActiveQrUrl(targetUrl);
      await navigator.clipboard.writeText(pairUrl);
      toast(activeQrContext?.mode === 'join' ? 'Copied Shared Hub Invite link!' : 'Copied phone pairing link!');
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
  ensureHubsInitialized(state);
  // Ensure categories list exists for users upgrading from earlier local IndexedDB state
  if (!Array.isArray(state.categories) || state.categories.length === 0) {
    const nowIso = new Date().toISOString();
    state.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, hubId: PERSONAL_HUB_ID, updatedAt: nowIso }));
  }
  repairCorruptedDates(state);

  // Handle 1-scan Personal Phone Pairing (#pair=...) OR Shared Hub Invite (#join=...)
  const paired = parsePairingHash(window.location.hash);
  const joined = parseJoinHubHash(window.location.hash);
  if (paired) {
    const personal = getPersonalHub(state);
    personal.webAppUrl = paired.webAppUrl;
    personal.syncToken = paired.syncToken;
    state.settings.webAppUrl = paired.webAppUrl;
    state.settings.syncToken = paired.syncToken;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    logSync(true, 'Paired Personal Hub via QR code (URL hash scrubbed)');
  } else if (joined) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
    logSync(true, `Joining Shared Hub "${joined.label}" via Invite QR (URL hash scrubbed)`);
  }

  state.tombstones = state.tombstones || {};
  state.tombstonesByHub = state.tombstonesByHub || {};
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
  } else if (joined) {
    toast(`👥 Joining Shared Hub "${joined.label}"...`);
    ctx.addSharedHub(joined);
  }

  window.addEventListener('hashchange', async () => {
    const p = parsePairingHash(window.location.hash);
    if (p) {
      const personal = getPersonalHub(state);
      personal.webAppUrl = p.webAppUrl;
      personal.syncToken = p.syncToken;
      state.settings.webAppUrl = p.webAppUrl;
      state.settings.syncToken = p.syncToken;
      history.replaceState(null, '', window.location.pathname + window.location.search);
      await persistAndRender('📱 Phone paired! Pulling live data...', { skipAutoPush: true });
      ctx.pullGoogleData();
      return;
    }
    const j = parseJoinHubHash(window.location.hash);
    if (j) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      await ctx.addSharedHub(j);
    }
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
