// Federated Hubs Registry & User Identity Helpers (Option A Multi-User)

export const PERSONAL_HUB_ID = 'personal';

export function getUserDisplayName(state) {
  return (state?.settings?.userProfile?.displayName || 'Me').trim() || 'Me';
}

export function getDriCycleList(state) {
  const me = getUserDisplayName(state);
  const collabs = (state?.settings?.userProfile?.collaborators || ['Partner'])
    .map((s) => String(s).trim())
    .filter(Boolean);
  const list = [me];
  for (const c of collabs) {
    if (!list.some((x) => x.toLowerCase() === c.toLowerCase())) list.push(c);
  }
  list.push('Unassigned');
  return list;
}

export function isDriMine(driValue, state) {
  if (!driValue) return false;
  const v = String(driValue).trim().toLowerCase();
  const me = getUserDisplayName(state).toLowerCase();
  return v === me || v === 'me';
}

export function isHubConfigured(hub) {
  return Boolean(
    hub &&
      hub.webAppUrl &&
      hub.webAppUrl.trim().startsWith('https://script.google.com/') &&
      hub.syncToken &&
      hub.syncToken.trim().length >= 8
  );
}

/**
 * Ensures `state.settings.hubs` exists and stays synced with legacy `webAppUrl`/`syncToken` fields.
 */
export function ensureHubsInitialized(state) {
  state.settings = state.settings || {};
  if (!state.settings.userProfile) {
    state.settings.userProfile = {
      displayName: 'Me',
      collaborators: ['Partner']
    };
  }
  if (!Array.isArray(state.settings.hubs) || state.settings.hubs.length === 0) {
    state.settings.hubs = [
      {
        id: PERSONAL_HUB_ID,
        label: 'Personal (Private)',
        scope: 'personal',
        webAppUrl: state.settings.webAppUrl || '',
        syncToken: state.settings.syncToken || '',
        lastSyncedAt: state.settings.lastSyncedAt || null,
        remoteMeta: state.settings.remoteMeta || null
      }
    ];
  } else {
    // Ensure personal hub always exists at index 0
    let personal = state.settings.hubs.find((h) => h.id === PERSONAL_HUB_ID);
    if (!personal) {
      personal = {
        id: PERSONAL_HUB_ID,
        label: 'Personal (Private)',
        scope: 'personal',
        webAppUrl: state.settings.webAppUrl || '',
        syncToken: state.settings.syncToken || '',
        lastSyncedAt: state.settings.lastSyncedAt || null,
        remoteMeta: state.settings.remoteMeta || null
      };
      state.settings.hubs.unshift(personal);
    } else {
      // Backwards compatibility mirror
      if (!personal.webAppUrl && state.settings.webAppUrl) personal.webAppUrl = state.settings.webAppUrl;
      if (!personal.syncToken && state.settings.syncToken) personal.syncToken = state.settings.syncToken;
    }
  }

  state.userProjectPrefs = state.userProjectPrefs || {};
  return state.settings.hubs;
}

export function getPersonalHub(state) {
  const hubs = ensureHubsInitialized(state);
  return hubs.find((h) => h.id === PERSONAL_HUB_ID) || hubs[0];
}

export function getSharedHubs(state) {
  return ensureHubsInitialized(state).filter((h) => h.id !== PERSONAL_HUB_ID);
}

export function getAllHubs(state) {
  return ensureHubsInitialized(state);
}

export function getConfiguredHubs(state) {
  return ensureHubsInitialized(state).filter(isHubConfigured);
}

export function getHubById(state, hubId) {
  const id = hubId || PERSONAL_HUB_ID;
  return ensureHubsInitialized(state).find((h) => h.id === id) || getPersonalHub(state);
}

export function isSharedItem(item) {
  return Boolean(item && item.hubId && item.hubId !== PERSONAL_HUB_ID);
}

export function getHubBadgeLabel(state, hubId) {
  if (!hubId || hubId === PERSONAL_HUB_ID) return 'Personal';
  const hub = getHubById(state, hubId);
  return hub ? hub.label : 'Shared';
}

/**
 * Returns effective per-user prioritization prefs (lexorank, manualBoost, priority)
 * so reordering a shared project never overwrites a collaborator's order.
 */
export function getEffectiveProjectPrefs(project, state) {
  const pref = state?.userProjectPrefs?.[project.id];
  return {
    lexorank: pref && typeof pref.lexorank === 'number' ? pref.lexorank : (project.lexorank ?? 1000),
    manualBoost: pref && typeof pref.manualBoost === 'number' ? pref.manualBoost : (project.manualBoost ?? 0),
    priority: pref && typeof pref.personalPriority === 'number' ? pref.personalPriority : (project.priority ?? 0.5)
  };
}
