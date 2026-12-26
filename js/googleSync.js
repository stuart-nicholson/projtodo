// Path A Federated Multi-Hub Sync Client:
// Talks to Personal + Shared Google Apps Script Web Apps (/exec) with zero CORS preflight

import { isHubConfigured, PERSONAL_HUB_ID } from './hubs.js';

export function isSyncConfigured(settings) {
  if (!settings) return false;
  if (Array.isArray(settings.hubs) && settings.hubs.some(isHubConfigured)) {
    return true;
  }
  return Boolean(
    settings.webAppUrl &&
      settings.webAppUrl.trim().startsWith('https://script.google.com/') &&
      settings.syncToken &&
      settings.syncToken.trim().length >= 8
  );
}

function normalizeWebAppUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (/\/dev(\?|$)/.test(trimmed)) {
    throw new Error('URL ends in /dev (test deployment). Please use the production Web App URL ending in /exec.');
  }
  return trimmed.replace(/\/macros\/u\/\d+\/s\//, '/macros/s/');
}

async function gasGet(webAppUrl, token, action, extraParams = {}) {
  const base = normalizeWebAppUrl(webAppUrl);
  const sep = base.includes('?') ? '&' : '?';
  const qs = new URLSearchParams({ action, token: token.trim(), ...extraParams }).toString();
  const url = `${base}${sep}${qs}`;
  const res = await fetch(url, { method: 'GET', redirect: 'follow', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status} from Apps Script Web App`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Apps Script returned an error');
  return json;
}

/**
 * Uses text/plain;charset=utf-8 so the browser skips CORS OPTIONS preflight
 * (Google Apps Script Web Apps reject OPTIONS preflights).
 */
async function gasPost(webAppUrl, token, action, payload = {}) {
  const base = normalizeWebAppUrl(webAppUrl);
  const res = await fetch(base, {
    method: 'POST',
    redirect: 'follow',
    credentials: 'omit',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ token: token.trim(), action, payload })
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from Apps Script Web App`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Apps Script returned an error');
  return json;
}

export async function pingGoogleWorkspace(webAppUrl, token) {
  return gasGet(webAppUrl, token, 'ping');
}

export async function pullFromGoogleWorkspace(webAppUrl, token, { timeZone, myDriName } = {}) {
  const extra = {};
  if (timeZone) extra.tz = timeZone;
  if (myDriName) extra.dri = myDriName;
  const res = await gasGet(webAppUrl, token, 'pull', extra);
  return res.data;
}

/**
 * Pushes ONLY records owned by `hub.id` to that hub's Google Sheet.
 * Strictly personal tables (nags, emails, friends, journal, attention, userProjectPrefs)
 * are ONLY ever sent to the Personal Hub — never leaked to Shared Hubs!
 */
export async function pushHubStateToGoogleWorkspace(hub, state, { pushJournal = false } = {}) {
  const hubId = hub.id || PERSONAL_HUB_ID;
  const isPersonal = hubId === PERSONAL_HUB_ID || hub.scope === 'personal';
  const owns = (item) => (item.hubId || PERSONAL_HUB_ID) === hubId;

  const hubTombstones = (state.tombstonesByHub && state.tombstonesByHub[hubId]) || (isPersonal ? state.tombstones || {} : {});

  const payload = {
    hubScope: isPersonal ? 'personal' : 'shared',
    categories: (state.categories || []).filter(owns),
    projects: (state.projects || []).filter(owns),
    tasks: (state.tasks || []).filter(owns),
    pantryItems: (state.pantryItems || []).filter(owns),
    periodicTasks: (state.periodicTasks || []).filter(owns),
    completionsLog: (state.completionsLog || []).filter(owns),
    changeLog: (state.changeLog || []).filter(owns),
    tombstones: hubTombstones,
    timeZone: state.settings?.timeZone || 'America/Los_Angeles',
    myDriName: state.settings?.userProfile?.displayName || 'Me'
  };

  if (isPersonal) {
    payload.nags = state.nags || [];
    payload.flaggedEmails = state.flaggedEmails || [];
    payload.friends = state.friends || [];
    payload.attentionLog = state.attentionLog || [];
    payload.ideaBins = state.ideaBins || [];
    payload.routedBlocks = state.routedBlocks || [];
    payload.userProjectPrefs = Object.values(state.userProjectPrefs || {});
    payload.journalText = state.journalText;
    payload.pushJournal = pushJournal;
  }

  return gasPost(hub.webAppUrl, hub.syncToken, 'push_state', payload);
}

// Backwards-compatible wrapper for single-hub callers
export async function pushStateToGoogleWorkspace(webAppUrl, token, state, opts = {}) {
  return pushHubStateToGoogleWorkspace(
    { id: PERSONAL_HUB_ID, scope: 'personal', webAppUrl, syncToken: token },
    state,
    opts
  );
}

export async function createRemoteProjectDoc(webAppUrl, token, params) {
  const res = await gasPost(webAppUrl, token, 'create_project_doc', params);
  return res.project;
}

export async function updateRemoteDocTab(webAppUrl, token, { docId, projectId, tabName, text }) {
  return gasPost(webAppUrl, token, 'update_doc_tab', { docId, projectId, tabName, text });
}

/**
 * Concurrency-safe append-only Log entry for shared Google Docs (never overwrites collaborator edits).
 */
export async function appendRemoteDocLog(webAppUrl, token, { docId, projectId, entryText, actorName }) {
  return gasPost(webAppUrl, token, 'append_doc_log', { docId, projectId, entryText, actorName });
}

export async function updateRemoteCalendarDri(webAppUrl, token, { eventId, dropoffDri, pickupDri }) {
  return gasPost(webAppUrl, token, 'update_calendar_dri', { eventId, dropoffDri, pickupDri });
}

export async function runRemoteScraperAndPull(webAppUrl, token, { journalMode, timeZone } = {}) {
  return gasPost(webAppUrl, token, 'run_scraper', { journalMode, timeZone });
}

export async function syncRemoteGoogleTasks(webAppUrl, token) {
  return gasPost(webAppUrl, token, 'sync_google_tasks', {});
}

export async function syncRemoteProjectToTasks(webAppUrl, token, projectId) {
  return gasPost(webAppUrl, token, 'sync_project_to_tasks', { projectId });
}

export async function issueRemoteInviteToken(webAppUrl, token, collaboratorName) {
  return gasPost(webAppUrl, token, 'issue_invite_token', { collaboratorName });
}

/**
 * Builds a compact phone pairing URL for your Personal Hub (#pair=...).
 */
export function buildPairingUrl(targetAppUrl, webAppUrl, syncToken) {
  const base = (targetAppUrl || window.location.origin + window.location.pathname).trim().split('#')[0];
  const cleanGas = normalizeWebAppUrl(webAppUrl);
  const token = syncToken.trim();

  const deployMatch = cleanGas.match(/^https:\/\/script\.google\.com\/macros\/s\/([^/?#]+)\/exec$/);
  const params = new URLSearchParams();
  if (deployMatch) params.set('d', deployMatch[1]);
  else params.set('u', cleanGas);
  params.set('t', token);

  return `${base}#pair=${params.toString()}`;
}

/**
 * Builds a Shared Hub Invite URL (#join=...) so a collaborator can join ONLY that Shared Hub
 * without modifying their own Personal Hub.
 */
export function buildSharedHubJoinUrl(targetAppUrl, { label, webAppUrl, syncToken }) {
  const base = (targetAppUrl || window.location.origin + window.location.pathname).trim().split('#')[0];
  const cleanGas = normalizeWebAppUrl(webAppUrl);
  const deployMatch = cleanGas.match(/^https:\/\/script\.google\.com\/macros\/s\/([^/?#]+)\/exec$/);
  const params = new URLSearchParams();
  params.set('l', (label || 'Shared Hub').trim().slice(0, 32));
  if (deployMatch) params.set('d', deployMatch[1]);
  else params.set('u', cleanGas);
  params.set('t', syncToken.trim());

  return `${base}#join=${params.toString()}`;
}

export function parsePairingHash(hashStr) {
  if (!hashStr || !hashStr.startsWith('#pair=')) return null;
  const params = new URLSearchParams(hashStr.slice('#pair='.length));
  const token = params.get('t')?.trim();
  const deployId = params.get('d')?.trim();
  const rawUrl = params.get('u')?.trim();
  const webAppUrl = deployId
    ? `https://script.google.com/macros/s/${deployId}/exec`
    : rawUrl || '';

  if (!webAppUrl || !token) return null;
  return { webAppUrl, syncToken: token };
}

export function parseJoinHubHash(hashStr) {
  if (!hashStr || !hashStr.startsWith('#join=')) return null;
  const params = new URLSearchParams(hashStr.slice('#join='.length));
  const label = params.get('l')?.trim() || 'Shared Hub';
  const token = params.get('t')?.trim();
  const deployId = params.get('d')?.trim();
  const rawUrl = params.get('u')?.trim();
  const webAppUrl = deployId
    ? `https://script.google.com/macros/s/${deployId}/exec`
    : rawUrl || '';

  if (!webAppUrl || !token) return null;
  return { label, webAppUrl, syncToken: token };
}
