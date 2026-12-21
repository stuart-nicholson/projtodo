// Path A Sync Client: Talks to Google Apps Script Web App (/exec) with zero CORS preflight

export function isSyncConfigured(settings) {
  return Boolean(
    settings &&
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
  // Strip Chrome multi-account /u/0/ or /u/1/ segment if copied from address bar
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

export async function pullFromGoogleWorkspace(webAppUrl, token, { timeZone } = {}) {
  const res = await gasGet(webAppUrl, token, 'pull', timeZone ? { tz: timeZone } : {});
  return res.data;
}

export async function pushStateToGoogleWorkspace(webAppUrl, token, state, { pushJournal = false } = {}) {
  const payload = {
    projects: state.projects,
    tasks: state.tasks,
    pantryItems: state.pantryItems,
    periodicTasks: state.periodicTasks,
    nags: state.nags,
    flaggedEmails: state.flaggedEmails,
    friends: state.friends,
    completionsLog: state.completionsLog,
    changeLog: state.changeLog,
    attentionLog: state.attentionLog,
    ideaBins: state.ideaBins,
    routedBlocks: state.routedBlocks,
    tombstones: state.tombstones || {},
    journalText: state.journalText,
    timeZone: state.settings?.timeZone || 'America/Los_Angeles',
    pushJournal
  };
  return gasPost(webAppUrl, token, 'push_state', payload);
}

export async function createRemoteProjectDoc(webAppUrl, token, params) {
  const res = await gasPost(webAppUrl, token, 'create_project_doc', params);
  return res.project;
}

export async function updateRemoteDocTab(webAppUrl, token, { docId, projectId, tabName, text }) {
  return gasPost(webAppUrl, token, 'update_doc_tab', { docId, projectId, tabName, text });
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

/**
 * Builds a compact phone pairing URL using the URL #hash fragment
 * (hash fragments are never transmitted in HTTP requests to static hosts).
 */
export function buildPairingUrl(targetAppUrl, webAppUrl, syncToken) {
  const base = (targetAppUrl || window.location.origin + window.location.pathname).trim().split('#')[0];
  const cleanGas = normalizeWebAppUrl(webAppUrl);
  const token = syncToken.trim();

  // Compress standard Apps Script deployment URL to keep QR code compact & fast to scan
  const deployMatch = cleanGas.match(/^https:\/\/script\.google\.com\/macros\/s\/([^/?#]+)\/exec$/);
  const params = new URLSearchParams();
  if (deployMatch) {
    params.set('d', deployMatch[1]);
  } else {
    params.set('u', cleanGas);
  }
  params.set('t', token);

  return `${base}#pair=${params.toString()}`;
}

/**
 * Parses a #pair=... hash fragment into { webAppUrl, syncToken } or returns null.
 */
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
