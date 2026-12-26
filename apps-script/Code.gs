/**
 * ProjTodo — Google Apps Script Backend & Web App Bridge (Code.gs) — Phase 3B & 4
 *
 * Capabilities:
 *  1. 1-Click Workspace Bootstrapper & Schema Migrator (`bootstrapWorkspace`)
 *  2. Multi-Device Row-Level LWW Merge + Additive Logs (`applyPushState`)
 *  3. Bidirectional Google Tasks ChecklistProvider (`syncGoogleTasksChecklists`, `syncProjectMilestonesToTasks`)
 *     -> Enable Advanced Service: Apps Script left sidebar -> Services (+) -> Google Tasks API
 *  4. Per-Tab Snapshot-Diff Doc Scraper + Cross-Doc `>> #tag` Router (`scrapeModifiedProjectDocs`)
 *  5. Heading-Section & Bullet-Preserving Journal Tag Router with Stamp & Archive modes (`routeJournalInbox`)
 *  6. Kids Calendar DRI Analyzer & Companion Before-End Pickup Reminder Sync (`syncKidsCalendarEndReminders`)
 *
 * UPGRADING FROM EARLIER VERSION:
 *  1. Paste this file over Code.gs and Save.
 *  2. (Optional for Groceries/Checklists) Click Services (+) -> add "Google Tasks API".
 *  3. Run `bootstrapWorkspace` once (safely adds any new columns without erasing existing rows!).
 *  4. Click Deploy -> Manage deployments -> Edit (pencil) -> Version: "New version" -> Deploy.
 */

const DEFAULTS = {
  TIME_ZONE: 'America/Los_Angeles', // Default PST / PDT
  FAMILY_CALENDAR_ID: 'primary',
  JOURNAL_MODE: 'stamp', // 'stamp' | 'archive'
  DEFAULT_PICKUP_LEAD_MIN: 15,
  CALENDAR_LOOKAHEAD_HOURS: 48,
  GROCERIES_TASKLIST_TITLE: 'ProjTodo Groceries'
};

const DEFAULT_CATEGORIES_SEED = [
  ['CAT-1', 'Hardware', '#2563eb', 1],
  ['CAT-2', 'Home', '#059669', 2],
  ['CAT-3', 'Work', '#7c3aed', 3],
  ['CAT-4', 'Travel', '#0891b2', 4],
  ['CAT-5', 'Family', '#db2777', 5],
  ['CAT-6', 'Learning', '#d97706', 6],
  ['CAT-7', 'Personal', '#4f46e5', 7]
];

const SHEET_SCHEMAS = {
  Categories: ['id', 'name', 'color', 'sortOrder', 'updatedAt', 'deletedAt'],
  Projects: [
    'id', 'title', 'category', 'primaryTag', 'tagsJson', 'status',
    'priority', 'manualBoost', 'dueAt', 'lexorank', 'docId', 'docUrl', 'linksJson',
    'ownerId', 'updatedBy', 'createdAt', 'updatedAt', 'deletedAt'
  ],
  User_Project_Prefs: ['projectId', 'lexorank', 'manualBoost', 'personalPriority', 'updatedAt'],
  Tasks: [
    'id', 'projectId', 'title', 'status', 'activeMin', 'passiveMin',
    'executionMode', 'dueAt', 'lexorank', 'assignee', 'updatedBy', 'externalTaskId', 'updatedAt', 'deletedAt'
  ],
  Pantry_Items: [
    'id', 'name', 'category', 'state', 'lastBoughtAt', 'medianCycleDays', 'externalTaskId', 'updatedAt', 'deletedAt'
  ],
  Periodic_Tasks: [
    'id', 'title', 'recurMode', 'dayOfWeek', 'dayOfMonth', 'cadenceDays',
    'leadWindowDays', 'nextDueAt', 'lastCompletedAt', 'assignee', 'updatedBy', 'updatedAt', 'deletedAt'
  ],
  Nags: ['id', 'title', 'done', 'createdAt', 'updatedAt', 'deletedAt'],
  Flagged_Emails: ['id', 'account', 'from', 'subject', 'receivedAt', 'url', 'done', 'updatedAt'],
  Friends: ['id', 'name', 'email', 'targetCadenceDays', 'lastContactedAt', 'note', 'updatedAt', 'deletedAt'],
  Completions_Log: ['id', 'itemId', 'itemTitle', 'projectId', 'category', 'completedAt', 'source', 'completedBy'],
  Change_Log: ['id', 'batchId', 'projectId', 'entityId', 'timestamp', 'changeWeight', 'summary', 'actor', 'revertedAt'],
  Attention_Log: ['id', 'projectId', 'openedAt', 'dwellSec'],
  Idea_Bins: ['id', 'tag', 'suggestedCategory', 'snippetsJson', 'updatedAt', 'deletedAt'],
  Routed_Blocks: ['hash', 'source', 'targetProjectId', 'targetTitle', 'targetTab', 'routedAt']
};

// ============================================================================
// 1. ONE-CLICK WORKSPACE BOOTSTRAPPER & NON-DESTRUCTIVE SCHEMA MIGRATOR
// ============================================================================

function bootstrapWorkspace() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();

  const ssFile = DriveApp.getFileById(ss.getId());
  const parents = ssFile.getParents();
  const rootFolder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();

  const projectsFolder = getOrCreateSubfolder(rootFolder, 'Projects');
  const templatesFolder = getOrCreateSubfolder(rootFolder, '_Templates');
  const snapshotsFolder = getOrCreateSubfolder(rootFolder, '.snapshots');

  let templateDocId = props.getProperty('TEMPLATE_DOC_ID');
  if (!templateDocId || !fileExists(templateDocId)) {
    const existing = templatesFolder.getFilesByName('Project_Template');
    if (existing.hasNext()) {
      templateDocId = existing.next().getId();
    } else {
      const doc = DocumentApp.create('Project_Template');
      const body = doc.getBody();
      body.appendParagraph('Category: {{CATEGORY}}');
      body.appendParagraph('Tags: {{TAG}}');
      body.appendParagraph('Status: Active');
      body.appendParagraph('Due: {{DUE}}');
      body.appendParagraph('');
      body.appendParagraph('{{SUMMARY}}');
      doc.saveAndClose();
      DriveApp.getFileById(doc.getId()).moveTo(templatesFolder);
      templateDocId = doc.getId();
    }
  }

  let journalDocId = props.getProperty('JOURNAL_DOC_ID');
  if (!journalDocId || !fileExists(journalDocId)) {
    const existing = rootFolder.getFilesByName('Journal_Inbox');
    if (existing.hasNext()) {
      journalDocId = existing.next().getId();
    } else {
      const doc = DocumentApp.create('Journal_Inbox');
      const today = new Date().toISOString().slice(0, 10);
      doc.getBody().appendParagraph('### ' + today);
      doc.getBody().appendParagraph('');
      doc.getBody().appendParagraph('Write chronological thoughts here with #project-tag or ## Heading #tag #research');
      doc.saveAndClose();
      DriveApp.getFileById(doc.getId()).moveTo(rootFolder);
      journalDocId = doc.getId();
    }
  }

  // Create or safely migrate every canonical tab header (preserves existing rows!)
  Object.keys(SHEET_SCHEMAS).forEach((tabName) => {
    let sheet = ss.getSheetByName(tabName);
    const desiredHeaders = SHEET_SCHEMAS[tabName];
    if (!sheet) {
      sheet = ss.insertSheet(tabName);
      sheet.getRange(1, 1, 1, desiredHeaders.length).setValues([desiredHeaders]);
      sheet.setFrozenRows(1);
      return;
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, desiredHeaders.length).setValues([desiredHeaders]);
      sheet.setFrozenRows(1);
    } else {
      const existingHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
      const missing = desiredHeaders.filter((h) => existingHeaders.indexOf(h) === -1);
      if (missing.length > 0) {
        sheet.getRange(1, existingHeaders.length + 1, 1, missing.length).setValues([missing]);
      }
    }
  });

  // Seed default Categories tab if empty (only header row)
  const catSheet = ss.getSheetByName('Categories');
  if (catSheet && catSheet.getLastRow() <= 1) {
    const nowIso = new Date().toISOString();
    const seedRows = DEFAULT_CATEGORIES_SEED.map((c) => [c[0], c[1], c[2], c[3], nowIso, '']);
    catSheet.getRange(2, 1, seedRows.length, 6).setValues(seedRows);
  }

  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
    ss.deleteSheet(defaultSheet);
  }

  let syncToken = props.getProperty('SYNC_TOKEN');
  if (!syncToken) {
    syncToken =
      Utilities.getUuid().replace(/-/g, '') +
      Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  }

  props.setProperties({
    PROJECTS_FOLDER_ID: projectsFolder.getId(),
    TEMPLATES_FOLDER_ID: templatesFolder.getId(),
    SNAPSHOTS_FOLDER_ID: snapshotsFolder.getId(),
    TEMPLATE_DOC_ID: templateDocId,
    JOURNAL_DOC_ID: journalDocId,
    FAMILY_CALENDAR_ID: props.getProperty('FAMILY_CALENDAR_ID') || DEFAULTS.FAMILY_CALENDAR_ID,
    JOURNAL_MODE: props.getProperty('JOURNAL_MODE') || DEFAULTS.JOURNAL_MODE,
    SYNC_TOKEN: syncToken
  });

  Logger.log('====================================================');
  Logger.log('ProjTodo Workspace Ready & Schema Migrated!');
  Logger.log('Master Sheet ID:    ' + ss.getId());
  Logger.log('SYNC_TOKEN:         ' + syncToken);
  Logger.log('Google Tasks API:   ' + (isTasksApiEnabled() ? 'ENABLED' : 'Not enabled yet (Services + -> Google Tasks API)'));
  Logger.log('Project_Template:   https://docs.google.com/document/d/' + templateDocId + '/edit');
  Logger.log('Journal_Inbox:      https://docs.google.com/document/d/' + journalDocId + '/edit');
  Logger.log('====================================================');
}

function getSyncToken() {
  const token = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
  Logger.log('SYNC_TOKEN: ' + token);
  return token;
}

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('runScheduledSync').timeBased().everyMinutes(10).create();
  Logger.log('Installed 10-minute trigger for runScheduledSync().');
}

function runScheduledSync() {
  scrapeModifiedProjectDocs();
  routeJournalInbox();
  syncKidsCalendarEndReminders();
  if (isTasksApiEnabled()) {
    syncGoogleTasksChecklists();
  }
}

// ============================================================================
// 2. WEB APP JSON BRIDGE (doGet / doPost) — ZERO-PREFLIGHT CORS COMPATIBLE
// ============================================================================

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const auth = resolveTokenActor(params.token);
    if (!auth.ok) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid SYNC_TOKEN' });
    }

    const action = params.action || 'ping';
    if (action === 'ping') {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const props = PropertiesService.getScriptProperties();
      const tokensMap = safeJsonParse(props.getProperty('TOKENS_MAP'), {});
      return jsonResponse({
        ok: true,
        sheetName: ss.getName(),
        sheetId: ss.getId(),
        actorName: auth.actorName,
        isOwner: auth.isOwner,
        collaboratorCount: Object.keys(tokensMap).length,
        tasksApiEnabled: isTasksApiEnabled(),
        lastScrapeIso: props.getProperty('LAST_SCRAPE_ISO') || null,
        journalDocUrl: props.getProperty('JOURNAL_DOC_ID')
          ? 'https://docs.google.com/document/d/' + props.getProperty('JOURNAL_DOC_ID') + '/edit'
          : null,
        templateDocUrl: props.getProperty('TEMPLATE_DOC_ID')
          ? 'https://docs.google.com/document/d/' + props.getProperty('TEMPLATE_DOC_ID') + '/edit'
          : null,
        serverTime: new Date().toISOString()
      });
    }

    if (action === 'pull') {
      const props = PropertiesService.getScriptProperties();
      if (params.tz) props.setProperty('APP_TIME_ZONE', String(params.tz));
      if (params.dri && auth.isOwner) props.setProperty('MY_DRI_NAME', String(params.dri));
      return jsonResponse({ ok: true, data: buildFullPullPayload(params.tz) });
    }

    return jsonResponse({ ok: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.stack ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  let hasLock = false;
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    const auth = resolveTokenActor(body.token);
    if (!auth.ok) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid SYNC_TOKEN' });
    }

    // Serialize concurrent multi-user writes to prevent Sheet row races
    lock.waitLock(15000);
    hasLock = true;

    const action = body.action;
    const payload = body.payload || {};

    if (action === 'push_state') {
      const props = PropertiesService.getScriptProperties();
      if (payload.timeZone) props.setProperty('APP_TIME_ZONE', String(payload.timeZone));
      if (payload.myDriName && auth.isOwner) props.setProperty('MY_DRI_NAME', String(payload.myDriName));
      const mergeStats = applyPushStateLww(payload, auth.actorName);
      return jsonResponse({ ok: true, mergeStats, actorName: auth.actorName, syncedAt: new Date().toISOString() });
    }

    if (action === 'create_project_doc') {
      const created = createProjectFromTemplate(
        payload.title || 'Untitled Project',
        payload.category || 'Personal',
        payload.primaryTag || '',
        payload.dueAt || '',
        payload.summary || '',
        payload.initialLog || '',
        payload.priority || 0.5,
        auth.actorName
      );
      return jsonResponse({ ok: true, project: created });
    }

    if (action === 'update_doc_tab') {
      const diff = updateProjectDocTab(payload.docId, payload.projectId, payload.tabName, payload.text, auth.actorName);
      return jsonResponse({ ok: true, diff });
    }

    if (action === 'append_doc_log') {
      const diff = appendProjectDocLog(
        payload.docId,
        payload.projectId,
        payload.entryText,
        payload.actorName || auth.actorName
      );
      return jsonResponse({ ok: true, diff });
    }

    if (action === 'issue_invite_token') {
      if (!auth.isOwner) {
        return jsonResponse({ ok: false, error: 'Only the Hub owner can issue collaborator invite tokens.' });
      }
      const issued = issueCollaboratorToken(payload.collaboratorName || 'Collaborator');
      return jsonResponse({ ok: true, invite: issued });
    }

    if (action === 'update_calendar_dri') {
      const updated = updateCalendarEventDri(payload.eventId, payload.dropoffDri, payload.pickupDri);
      return jsonResponse({ ok: true, updated });
    }

    if (action === 'run_scraper') {
      if (payload.timeZone) {
        PropertiesService.getScriptProperties().setProperty('APP_TIME_ZONE', String(payload.timeZone));
      }
      const scrapeRes = scrapeModifiedProjectDocs();
      const routeRes = routeJournalInbox(payload.journalMode);
      syncKidsCalendarEndReminders();
      const tasksRes = isTasksApiEnabled() ? syncGoogleTasksChecklists() : { skipped: true };
      return jsonResponse({
        ok: true,
        scrapeRes,
        routeRes,
        tasksRes,
        data: buildFullPullPayload(payload.timeZone)
      });
    }

    if (action === 'sync_google_tasks') {
      if (!isTasksApiEnabled()) {
        return jsonResponse({
          ok: false,
          error: 'Google Tasks API is not enabled in Apps Script yet. In Apps Script editor click Services (+) -> Google Tasks API -> Add, then redeploy New version.'
        });
      }
      const tasksRes = syncGoogleTasksChecklists();
      return jsonResponse({ ok: true, tasksRes, data: buildFullPullPayload() });
    }

    if (action === 'sync_project_to_tasks') {
      if (!isTasksApiEnabled()) {
        return jsonResponse({
          ok: false,
          error: 'Enable Services (+) -> Google Tasks API in Apps Script first.'
        });
      }
      const res = syncProjectMilestonesToTasks(payload.projectId);
      return jsonResponse({ ok: true, res, data: buildFullPullPayload() });
    }

    return jsonResponse({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.stack ? err.message : err) });
  } finally {
    if (hasLock) lock.releaseLock();
  }
}

function resolveTokenActor(candidate) {
  if (!candidate) return { ok: false };
  const props = PropertiesService.getScriptProperties();
  const ownerToken = props.getProperty('SYNC_TOKEN');
  const tok = String(candidate).trim();
  if (ownerToken && tok === String(ownerToken)) {
    return { ok: true, isOwner: true, actorName: props.getProperty('MY_DRI_NAME') || 'Owner' };
  }
  const tokensMap = safeJsonParse(props.getProperty('TOKENS_MAP'), {});
  if (tokensMap[tok]) {
    const entry = tokensMap[tok];
    return { ok: true, isOwner: false, actorName: typeof entry === 'string' ? entry : entry.name || 'Collaborator' };
  }
  return { ok: false };
}

function issueCollaboratorToken(collaboratorName) {
  const name = String(collaboratorName || 'Collaborator').trim();
  const props = PropertiesService.getScriptProperties();
  const tokensMap = safeJsonParse(props.getProperty('TOKENS_MAP'), {});
  // Reuse existing token for same collaborator name if present
  const existingKey = Object.keys(tokensMap).find(
    (k) => String(tokensMap[k].name || tokensMap[k]).toLowerCase() === name.toLowerCase()
  );
  if (existingKey) {
    return { name, token: existingKey, reused: true };
  }
  const newToken =
    'col_' +
    Utilities.getUuid().replace(/-/g, '') +
    Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  tokensMap[newToken] = { name, createdAt: new Date().toISOString() };
  props.setProperty('TOKENS_MAP', JSON.stringify(tokensMap));
  Logger.log('Issued collaborator token for ' + name + ': ' + newToken);
  return { name, token: newToken, reused: false };
}

function revokeCollaboratorToken(collaboratorName) {
  const props = PropertiesService.getScriptProperties();
  const tokensMap = safeJsonParse(props.getProperty('TOKENS_MAP'), {});
  let removed = 0;
  Object.keys(tokensMap).forEach((k) => {
    const n = String(tokensMap[k].name || tokensMap[k]);
    if (n.toLowerCase() === String(collaboratorName || '').toLowerCase()) {
      delete tokensMap[k];
      removed++;
    }
  });
  props.setProperty('TOKENS_MAP', JSON.stringify(tokensMap));
  Logger.log('Revoked ' + removed + ' token(s) for ' + collaboratorName);
  return removed;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function isTasksApiEnabled() {
  return typeof Tasks !== 'undefined' && Tasks && Boolean(Tasks.Tasklists);
}

// ============================================================================
// 3. PULL & MULTI-DEVICE ROW-LEVEL LWW MERGE (CONFLICT-SAFE!)
// ============================================================================

function buildFullPullPayload(overrideTz) {
  const props = PropertiesService.getScriptProperties();
  const tz = overrideTz || props.getProperty('APP_TIME_ZONE') || DEFAULTS.TIME_ZONE;

  const categories = readTabObjects('Categories')
    .filter((r) => !r.deletedAt)
    .map((r, idx) => ({
      id: String(r.id || 'CAT-' + (idx + 1)),
      name: String(r.name || 'Personal'),
      color: String(r.color || '#2563eb'),
      sortOrder: Number(r.sortOrder) || idx + 1,
      updatedAt: normalizeIsoTimestamp(r.updatedAt)
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const projects = readTabObjects('Projects')
    .filter((r) => !r.deletedAt)
    .map((row) => {
      const tags = safeJsonParse(row.tagsJson, row.primaryTag ? [row.primaryTag] : []);
      const links = safeJsonParse(row.linksJson, []);
      let tabs = { Summary: '', Milestones: '', Log: '', Research: '' };
      if (row.docId && fileExists(row.docId)) {
        try {
          tabs = readDocTabsMap(row.docId);
        } catch (e) {}
      }
      return {
        id: String(row.id),
        title: String(row.title || 'Untitled'),
        category: String(row.category || 'Personal'),
        primaryTag: String(row.primaryTag || ''),
        tags,
        status: String(row.status || 'active'),
        priority: Number(row.priority) || 0.5,
        manualBoost: Number(row.manualBoost) || 0,
        dueAt: normalizeDateDot(row.dueAt, tz) || null,
        lexorank: Number(row.lexorank) || 1000,
        docId: row.docId ? String(row.docId) : '',
        docUrl: String(row.docUrl || ''),
        links: links.length ? links : row.docUrl ? [{ type: 'gdoc', label: row.title + ' (Doc)', url: row.docUrl }] : [],
        ownerId: String(row.ownerId || ''),
        updatedBy: String(row.updatedBy || ''),
        createdAt: normalizeIsoTimestamp(row.createdAt),
        updatedAt: normalizeIsoTimestamp(row.updatedAt || row.createdAt),
        tabs
      };
    });

  const userProjectPrefs = readTabObjects('User_Project_Prefs').map((r) => ({
    projectId: String(r.projectId || ''),
    lexorank: r.lexorank !== '' && r.lexorank !== undefined ? Number(r.lexorank) : undefined,
    manualBoost: r.manualBoost !== '' && r.manualBoost !== undefined ? Number(r.manualBoost) : undefined,
    personalPriority: r.personalPriority !== '' && r.personalPriority !== undefined ? Number(r.personalPriority) : undefined,
    updatedAt: normalizeIsoTimestamp(r.updatedAt)
  }));

  const tasks = readTabObjects('Tasks')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: String(r.id),
      projectId: String(r.projectId || ''),
      title: String(r.title || ''),
      status: String(r.status || 'todo'),
      activeMin: Number(r.activeMin) || 15,
      passiveMin: Number(r.passiveMin) || 0,
      executionMode: String(r.executionMode || 'focused'),
      dueAt: normalizeDateDot(r.dueAt, tz) || null,
      lexorank: Number(r.lexorank) || 1000,
      assignee: String(r.assignee || ''),
      updatedBy: String(r.updatedBy || ''),
      externalTaskId: String(r.externalTaskId || ''),
      updatedAt: normalizeIsoTimestamp(r.updatedAt)
    }));

  const pantryItems = readTabObjects('Pantry_Items')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: String(r.id),
      name: String(r.name || ''),
      category: String(r.category || 'Groceries'),
      state: String(r.state || 'STOCKED'),
      lastBoughtAt: normalizeIsoTimestamp(r.lastBoughtAt),
      medianCycleDays: Number(r.medianCycleDays) || 7,
      externalTaskId: String(r.externalTaskId || ''),
      updatedAt: normalizeIsoTimestamp(r.updatedAt || r.lastBoughtAt)
    }));

  const periodicTasks = readTabObjects('Periodic_Tasks')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: String(r.id),
      title: String(r.title || ''),
      recurMode: String(r.recurMode || 'after_completion'),
      dayOfWeek: r.dayOfWeek !== '' && r.dayOfWeek !== undefined ? Number(r.dayOfWeek) : undefined,
      dayOfMonth: r.dayOfMonth !== '' && r.dayOfMonth !== undefined ? Number(r.dayOfMonth) : undefined,
      cadenceDays: Number(r.cadenceDays) || 7,
      leadWindowDays: Number(r.leadWindowDays) || 2,
      nextDueAt: normalizeDateDot(r.nextDueAt, tz) || Utilities.formatDate(new Date(), tz, 'yyyy.MM.dd'),
      lastCompletedAt: normalizeIsoTimestamp(r.lastCompletedAt),
      assignee: String(r.assignee || ''),
      updatedBy: String(r.updatedBy || ''),
      updatedAt: normalizeIsoTimestamp(r.updatedAt || r.lastCompletedAt)
    }));

  const nags = readTabObjects('Nags')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: String(r.id),
      title: String(r.title || ''),
      done: String(r.done).toLowerCase() === 'true' || r.done === true,
      createdAt: normalizeIsoTimestamp(r.createdAt),
      updatedAt: normalizeIsoTimestamp(r.updatedAt || r.createdAt)
    }));

  const flaggedEmails = readTabObjects('Flagged_Emails').map((r) => ({
    id: String(r.id),
    account: String(r.account || 'Personal'),
    from: String(r.from || ''),
    subject: String(r.subject || ''),
    receivedAt: normalizeIsoTimestamp(r.receivedAt),
    url: String(r.url || 'https://mail.google.com'),
    done: String(r.done).toLowerCase() === 'true' || r.done === true,
    updatedAt: normalizeIsoTimestamp(r.updatedAt || r.receivedAt)
  }));

  const friends = readTabObjects('Friends')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: String(r.id),
      name: String(r.name || ''),
      email: String(r.email || ''),
      targetCadenceDays: Number(r.targetCadenceDays) || 60,
      lastContactedAt: normalizeIsoTimestamp(r.lastContactedAt),
      note: String(r.note || ''),
      updatedAt: normalizeIsoTimestamp(r.updatedAt || r.lastContactedAt)
    }));

  const completionsLog = readTabObjects('Completions_Log').map((r) => ({
    id: String(r.id),
    itemId: String(r.itemId || ''),
    itemTitle: String(r.itemTitle || ''),
    projectId: r.projectId ? String(r.projectId) : null,
    category: String(r.category || 'Task'),
    completedAt: normalizeIsoTimestamp(r.completedAt),
    source: String(r.source || 'app'),
    completedBy: String(r.completedBy || '')
  }));

  const changeLog = readTabObjects('Change_Log').map((r) => ({
    id: String(r.id),
    batchId: String(r.batchId || ''),
    projectId: String(r.projectId || ''),
    entityId: String(r.entityId || ''),
    timestamp: normalizeIsoTimestamp(r.timestamp),
    changeWeight: Number(r.changeWeight) || 0.5,
    summary: String(r.summary || ''),
    actor: String(r.actor || ''),
    revertedAt: r.revertedAt ? normalizeIsoTimestamp(r.revertedAt) : null
  }));

  const attentionLog = readTabObjects('Attention_Log').map((r) => ({
    id: String(r.id),
    projectId: String(r.projectId || ''),
    openedAt: normalizeIsoTimestamp(r.openedAt),
    dwellSec: Number(r.dwellSec) || 15
  }));

  const ideaBins = readTabObjects('Idea_Bins')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: String(r.id),
      tag: String(r.tag || ''),
      suggestedCategory: String(r.suggestedCategory || 'Personal'),
      snippets: safeJsonParse(r.snippetsJson, []),
      updatedAt: String(r.updatedAt || new Date().toISOString())
    }));

  const routedBlocks = readTabObjects('Routed_Blocks').map((r) => ({
    hash: String(r.hash),
    source: String(r.source || 'Journal_Inbox'),
    targetProjectId: r.targetProjectId ? String(r.targetProjectId) : null,
    targetTitle: String(r.targetTitle || ''),
    targetTab: String(r.targetTab || 'Log'),
    routedAt: String(r.routedAt || new Date().toISOString())
  }));

  let journalText = '';
  const journalDocId = props.getProperty('JOURNAL_DOC_ID');
  if (journalDocId && fileExists(journalDocId)) {
    journalText = DocumentApp.openById(journalDocId).getBody().getText();
  }

  const calendarEvents = fetchUpcomingCalendarEvents(tz);

  return {
    categories,
    projects,
    userProjectPrefs,
    tasks,
    pantryItems,
    periodicTasks,
    nags,
    flaggedEmails,
    friends,
    completionsLog,
    changeLog,
    attentionLog,
    ideaBins,
    routedBlocks,
    journalText,
    calendarEvents,
    tasksApiEnabled: isTasksApiEnabled(),
    syncedAt: new Date().toISOString()
  };
}

/**
 * Row-Level Last-Write-Wins (LWW) merge for mutable tables + Additive merge for logs!
 * Prevents offline edits on phone & desktop from overwriting each other.
 */
function applyPushStateLww(payload, actorName) {
  const props = PropertiesService.getScriptProperties();
  const nowIso = new Date().toISOString();
  const actor = actorName || payload.myDriName || 'Owner';
  const tombstones = payload.tombstones || {}; // { entityType: { id: deletedAtIso } }
  const stats = {};

  const withTombstones = (type, list) => {
    const out = (list || []).slice();
    const map = tombstones[type] || {};
    Object.keys(map).forEach((id) => {
      if (!out.some((x) => String(x.id) === String(id))) {
        out.push({ id, deletedAt: map[id], updatedAt: map[id], updatedBy: actor });
      }
    });
    return out;
  };

  if (Array.isArray(payload.categories)) {
    stats.categories = mergeTabLww('Categories', 'id', withTombstones('category', payload.categories));
  }

  if (Array.isArray(payload.userProjectPrefs)) {
    stats.prefs = mergeTabLww('User_Project_Prefs', 'projectId', payload.userProjectPrefs);
  }

  if (Array.isArray(payload.projects)) {
    stats.projects = mergeTabLww(
      'Projects',
      'id',
      withTombstones(
        'project',
        payload.projects.map((p) => ({
          id: p.id,
          title: p.title,
          category: p.category,
          primaryTag: p.primaryTag,
          tagsJson: JSON.stringify(p.tags || []),
          status: p.status || 'active',
          priority: p.priority ?? 0.5,
          manualBoost: p.manualBoost ?? 0,
          dueAt: p.dueAt || '',
          lexorank: p.lexorank ?? 1000,
          docId: p.docId || '',
          docUrl: p.docUrl || '',
          linksJson: JSON.stringify(p.links || []),
          ownerId: p.ownerId || actor,
          updatedBy: p.updatedBy || actor,
          createdAt: p.createdAt || nowIso,
          updatedAt: p.updatedAt || nowIso,
          deletedAt: p.deletedAt || ''
        }))
      )
    );
  }

  if (Array.isArray(payload.tasks)) {
    stats.tasks = mergeTabLww('Tasks', 'id', withTombstones('task', payload.tasks));
  }
  if (Array.isArray(payload.pantryItems)) {
    stats.pantry = mergeTabLww('Pantry_Items', 'id', withTombstones('pantry', payload.pantryItems));
  }
  if (Array.isArray(payload.periodicTasks)) {
    stats.periodic = mergeTabLww('Periodic_Tasks', 'id', withTombstones('periodic', payload.periodicTasks));
  }
  if (Array.isArray(payload.nags)) {
    stats.nags = mergeTabLww('Nags', 'id', withTombstones('nag', payload.nags));
  }
  if (Array.isArray(payload.flaggedEmails)) {
    stats.emails = mergeTabLww('Flagged_Emails', 'id', payload.flaggedEmails);
  }
  if (Array.isArray(payload.friends)) {
    stats.friends = mergeTabLww('Friends', 'id', withTombstones('friend', payload.friends));
  }
  if (Array.isArray(payload.ideaBins)) {
    stats.bins = mergeTabLww(
      'Idea_Bins',
      'id',
      withTombstones(
        'bin',
        payload.ideaBins.map((b) => ({
          id: b.id,
          tag: b.tag,
          suggestedCategory: b.suggestedCategory || 'Personal',
          snippetsJson: JSON.stringify(b.snippets || []),
          updatedAt: b.updatedAt || nowIso,
          deletedAt: b.deletedAt || ''
        }))
      )
    );
  }

  // Additive append-only logs (never lose check-offs or edit history!)
  if (Array.isArray(payload.completionsLog)) {
    stats.completions = mergeTabAdditive('Completions_Log', 'id', payload.completionsLog);
  }
  if (Array.isArray(payload.changeLog)) {
    stats.changes = mergeTabAdditive('Change_Log', 'id', payload.changeLog);
  }
  if (Array.isArray(payload.attentionLog)) {
    stats.attention = mergeTabAdditive('Attention_Log', 'id', payload.attentionLog);
  }
  if (Array.isArray(payload.routedBlocks)) {
    stats.routed = mergeTabAdditive('Routed_Blocks', 'hash', payload.routedBlocks);
  }

  if (typeof payload.journalText === 'string' && payload.pushJournal) {
    const journalDocId = props.getProperty('JOURNAL_DOC_ID');
    if (journalDocId && fileExists(journalDocId)) {
      const doc = DocumentApp.openById(journalDocId);
      doc.getBody().setText(payload.journalText);
      doc.saveAndClose();
    }
  }

  return stats;
}

function mergeTabLww(tabName, keyCol, incomingList) {
  const existing = readTabObjects(tabName);
  const byKey = {};
  existing.forEach((row) => {
    const k = String(row[keyCol] || '');
    if (k) byKey[k] = row;
  });

  let updated = 0;
  let inserted = 0;

  incomingList.forEach((inc) => {
    const k = String(inc[keyCol] || '');
    if (!k) return;
    const prev = byKey[k];
    if (!prev) {
      byKey[k] = inc;
      inserted++;
      return;
    }
    const prevTs = Date.parse(prev.updatedAt || prev.lastBoughtAt || prev.createdAt || 0) || 0;
    const incTs = Date.parse(inc.updatedAt || inc.lastBoughtAt || inc.createdAt || 0) || 0;
    if (incTs >= prevTs) {
      // Preserve externalTaskId or docId if server already assigned one and client sent blank
      const merged = Object.assign({}, prev, inc);
      if (!merged.externalTaskId && prev.externalTaskId) merged.externalTaskId = prev.externalTaskId;
      if (!merged.docId && prev.docId) merged.docId = prev.docId;
      if (!merged.docUrl && prev.docUrl) merged.docUrl = prev.docUrl;
      byKey[k] = merged;
      updated++;
    }
  });

  writeTabObjects(tabName, Object.keys(byKey).map((k) => byKey[k]));
  return { inserted, updated, total: Object.keys(byKey).length };
}

function mergeTabAdditive(tabName, keyCol, incomingList) {
  const existing = readTabObjects(tabName);
  const byKey = {};
  existing.forEach((row) => {
    const k = String(row[keyCol] || '');
    if (k) byKey[k] = row;
  });

  let added = 0;
  incomingList.forEach((inc) => {
    const k = String(inc[keyCol] || '');
    if (!k) return;
    if (!byKey[k]) {
      byKey[k] = inc;
      added++;
    } else if (inc.revertedAt && !byKey[k].revertedAt) {
      byKey[k].revertedAt = inc.revertedAt;
    }
  });

  writeTabObjects(tabName, Object.keys(byKey).map((k) => byKey[k]));
  return { added, total: Object.keys(byKey).length };
}

// ============================================================================
// 4. BIDIRECTIONAL GOOGLE TASKS CHECKLIST PROVIDER (GROCERIES + PROJECTS)
// ============================================================================

function getOrCreateTaskList(title) {
  const lists = Tasks.Tasklists.list().items || [];
  for (let i = 0; i < lists.length; i++) {
    if (lists[i].title === title) return lists[i];
  }
  return Tasks.Tasklists.insert({ title });
}

/**
 * Bidirectional sync between Pantry_Items (LOW groceries) and Google Tasks list "ProjTodo Groceries".
 * - LOW item in ProjTodo -> created/reopened in Google Tasks
 * - Checked off in Google Tasks at the store -> marks STOCKED, logs Completions_Log, refines medianCycleDays
 * - Voice-added in Google Tasks ("Hey Google, add strawberries to ProjTodo Groceries") -> creates LOW Pantry item!
 */
function syncGoogleTasksChecklists() {
  const list = getOrCreateTaskList(DEFAULTS.GROCERIES_TASKLIST_TITLE);
  const remoteResp = Tasks.Tasks.list(list.id, { showCompleted: true, showHidden: true, maxResults: 100 });
  const remoteTasks = remoteResp.items || [];
  const remoteById = {};
  const remoteByTitle = {};
  remoteTasks.forEach((t) => {
    remoteById[t.id] = t;
    if (t.title) remoteByTitle[t.title.trim().toLowerCase()] = t;
  });

  const pantry = readTabObjects('Pantry_Items');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const compSheet = ss.getSheetByName('Completions_Log');
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();
  const seenRemoteIds = new Set();

  let pushedLow = 0;
  let checkedOffFromStore = 0;
  let importedVoiceItems = 0;

  // 1. Reconcile existing Pantry items against Google Tasks
  pantry.forEach((item) => {
    if (item.deletedAt) return;
    let rt = (item.externalTaskId && remoteById[item.externalTaskId]) || remoteByTitle[String(item.name).trim().toLowerCase()];

    if (rt) {
      seenRemoteIds.add(rt.id);
      item.externalTaskId = rt.id;

      if (item.state === 'LOW' && rt.status === 'completed') {
        // Check if completed AFTER item was flagged LOW
        const compMs = Date.parse(rt.completed || rt.updated || 0) || 0;
        const itemUpdMs = Date.parse(item.updatedAt || 0) || 0;
        if (compMs >= itemUpdMs - 60000) {
          // Checked off at the grocery store!
          const daysSince = Math.max(1, Math.round((nowMs - (Date.parse(item.lastBoughtAt) || nowMs)) / 86400000));
          const oldCycle = Number(item.medianCycleDays) || 7;
          item.medianCycleDays = Math.max(2, Math.round((oldCycle * 2 + daysSince) / 3));
          item.state = 'STOCKED';
          item.lastBoughtAt = rt.completed || nowIso;
          item.updatedAt = nowIso;
          compSheet.appendRow(['CMP_' + Date.now() + '_' + checkedOffFromStore, item.id, item.name, '', 'Pantry', item.lastBoughtAt, 'gtasks']);
          checkedOffFromStore++;
        } else {
          // Re-flagged LOW in ProjTodo more recently -> reopen in Google Tasks!
          Tasks.Tasks.patch({ status: 'needsAction', completed: null }, list.id, rt.id);
          pushedLow++;
        }
      } else if (item.state === 'STOCKED' && rt.status === 'needsAction') {
        const rtUpdMs = Date.parse(rt.updated || 0) || 0;
        const itemUpdMs = Date.parse(item.updatedAt || 0) || 0;
        if (rtUpdMs > itemUpdMs) {
          // Re-opened in Google Tasks -> mark LOW in ProjTodo
          item.state = 'LOW';
          item.updatedAt = nowIso;
        } else {
          // Bought in ProjTodo -> complete in Google Tasks
          Tasks.Tasks.patch({ status: 'completed' }, list.id, rt.id);
        }
      }
    } else if (item.state === 'LOW') {
      // Create new task in Google Tasks for LOW grocery item
      const created = Tasks.Tasks.insert({ title: item.name, notes: 'Synced from ProjTodo Pantry (' + item.id + ')' }, list.id);
      item.externalTaskId = created.id;
      seenRemoteIds.add(created.id);
      pushedLow++;
    }
  });

  // 2. Import any brand-new open items added directly in Google Tasks (e.g. via Google Assistant!)
  remoteTasks.forEach((rt) => {
    if (seenRemoteIds.has(rt.id) || rt.status === 'completed' || !rt.title) return;
    pantry.push({
      id: 'PAN_' + Date.now() + '_' + importedVoiceItems,
      name: rt.title.trim(),
      category: 'Groceries',
      state: 'LOW',
      lastBoughtAt: new Date(nowMs - 7 * 86400000).toISOString(),
      medianCycleDays: 7,
      externalTaskId: rt.id,
      updatedAt: nowIso,
      deletedAt: ''
    });
    importedVoiceItems++;
  });

  writeTabObjects('Pantry_Items', pantry);
  return { listTitle: list.title, pushedLow, checkedOffFromStore, importedVoiceItems };
}

/**
 * Syncs a specific Project's milestones bidirectionally to a dedicated Google Tasks list ("ProjTodo: <Project>").
 */
function syncProjectMilestonesToTasks(projectId) {
  const projects = readTabObjects('Projects');
  const proj = projects.find((p) => String(p.id) === String(projectId));
  if (!proj) throw new Error('Project not found: ' + projectId);

  const list = getOrCreateTaskList('ProjTodo: ' + proj.title);
  const remoteTasks = (Tasks.Tasks.list(list.id, { showCompleted: true, showHidden: true, maxResults: 100 }).items) || [];
  const remoteById = {};
  remoteTasks.forEach((t) => (remoteById[t.id] = t));

  const allTasks = readTabObjects('Tasks');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const compSheet = ss.getSheetByName('Completions_Log');
  const nowIso = new Date().toISOString();
  const seenIds = new Set();
  let exported = 0;
  let completedFromRemote = 0;
  let importedNew = 0;

  allTasks.forEach((t) => {
    if (String(t.projectId) !== String(projectId) || t.deletedAt) return;
    const rt = t.externalTaskId ? remoteById[t.externalTaskId] : null;
    if (rt) {
      seenIds.add(rt.id);
      if (t.status !== 'done' && rt.status === 'completed') {
        t.status = 'done';
        t.updatedAt = nowIso;
        compSheet.appendRow(['CMP_' + Date.now(), t.id, t.title, projectId, 'Task', rt.completed || nowIso, 'gtasks']);
        completedFromRemote++;
      } else if (t.status === 'done' && rt.status === 'needsAction') {
        Tasks.Tasks.patch({ status: 'completed' }, list.id, rt.id);
      }
    } else if (t.status !== 'done') {
      const created = Tasks.Tasks.insert(
        {
          title: t.title,
          notes: (t.activeMin || 15) + 'm · ' + (t.executionMode || 'focused') + ' · ProjTodo:' + t.id
        },
        list.id
      );
      t.externalTaskId = created.id;
      seenIds.add(created.id);
      exported++;
    }
  });

  remoteTasks.forEach((rt) => {
    if (seenIds.has(rt.id) || rt.status === 'completed' || !rt.title) return;
    allTasks.push({
      id: 'T_' + Date.now() + '_' + importedNew,
      projectId,
      title: rt.title.trim(),
      status: 'todo',
      activeMin: 15,
      passiveMin: 0,
      executionMode: 'focused',
      dueAt: rt.due ? String(rt.due).slice(0, 10) : '',
      lexorank: 9000 + importedNew * 100,
      externalTaskId: rt.id,
      updatedAt: nowIso,
      deletedAt: ''
    });
    importedNew++;
  });

  writeTabObjects('Tasks', allTasks);
  return { listTitle: list.title, exported, completedFromRemote, importedNew };
}

// ============================================================================
// 5. 4-TAB DOC TEMPLATE CLONER & TAB UPDATER
// ============================================================================

function createProjectFromTemplate(title, category, primaryTag, dueIso, summary, initialLog, priority, actorName) {
  const props = PropertiesService.getScriptProperties();
  const folder = DriveApp.getFolderById(props.getProperty('PROJECTS_FOLDER_ID'));
  const templateId = props.getProperty('TEMPLATE_DOC_ID');
  const actor = actorName || props.getProperty('MY_DRI_NAME') || 'Owner';

  const slug = (primaryTag || title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);

  const copy = DriveApp.getFileById(templateId).makeCopy(title, folder);
  const docId = copy.getId();
  const docUrl = copy.getUrl();
  const projectId = 'PT-' + String(Date.now()).slice(-4);
  copy.setDescription('[' + projectId + '] #' + slug + ' | Category: ' + category);

  const doc = DocumentApp.openById(docId);
  const summaryTab = findTabByTitle(doc, 'Summary');
  if (summaryTab) {
    const body = summaryTab.asDocumentTab().getBody();
    body.replaceText('\\{\\{TITLE\\}\\}', title);
    body.replaceText('\\{\\{CATEGORY\\}\\}', category);
    body.replaceText('\\{\\{TAG\\}\\}', '#' + slug);
    body.replaceText('\\{\\{DUE\\}\\}', dueIso || 'None');
    body.replaceText('\\{\\{SUMMARY\\}\\}', summary || 'Conceptual overview & goals.');
  }
  if (initialLog) {
    const logTab = findTabByTitle(doc, 'Log');
    if (logTab) logTab.asDocumentTab().getBody().appendParagraph(initialLog);
  }
  doc.saveAndClose();

  const nowIso = new Date().toISOString();
  const tabs = readDocTabsMap(docId);

  const snapFolder = DriveApp.getFolderById(props.getProperty('SNAPSHOTS_FOLDER_ID'));
  writeSnapshot(snapFolder, docId, extractAllTabsText(DocumentApp.openById(docId)));

  const project = {
    id: projectId,
    title,
    category,
    primaryTag: slug,
    tags: [slug, category.toLowerCase()],
    status: 'active',
    priority: Number(priority) || 0.5,
    manualBoost: 0,
    dueAt: dueIso || null,
    lexorank: 500,
    docId,
    docUrl,
    links: [{ type: 'gdoc', label: title + ' (4-Tab Doc)', url: docUrl }],
    ownerId: actor,
    updatedBy: actor,
    createdAt: nowIso,
    updatedAt: nowIso,
    tabs
  };

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.getSheetByName('Projects').appendRow([
    project.id, project.title, project.category, project.primaryTag,
    JSON.stringify(project.tags), project.status, project.priority, project.manualBoost,
    project.dueAt || '', project.lexorank, project.docId, project.docUrl,
    JSON.stringify(project.links), project.ownerId, project.updatedBy, project.createdAt, project.updatedAt, ''
  ]);

  return project;
}

function updateProjectDocTab(docId, projectId, tabName, newText, actorName) {
  if (!docId || !fileExists(docId)) return { deltaAbs: 0, docLen: 0, weight: 0 };
  const props = PropertiesService.getScriptProperties();
  const doc = DocumentApp.openById(docId);
  const tab = findTabByTitle(doc, tabName);
  if (!tab) return { deltaAbs: 0, docLen: 0, weight: 0 };

  const body = tab.asDocumentTab().getBody();
  const oldText = body.getText();
  body.setText(newText || '');
  doc.saveAndClose();

  const diff = computeTextDiff(oldText, newText || '');
  if (diff.deltaAbs > 0) {
    const snapFolder = DriveApp.getFolderById(props.getProperty('SNAPSHOTS_FOLDER_ID'));
    writeSnapshot(snapFolder, docId, extractAllTabsText(DocumentApp.openById(docId)));
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const nowIso = new Date().toISOString();
    ss.getSheetByName('Change_Log').appendRow([
      'ch_' + Date.now(),
      'batch_' + nowIso.slice(0, 13) + ':00Z',
      projectId || '',
      docId,
      nowIso,
      Math.max(0.25, diff.weight),
      'Edited [' + tabName + '] (Δ' + diff.deltaAbs + ' chars)',
      actorName || 'Owner',
      ''
    ]);
  }
  return diff;
}

/**
 * Concurrency-safe append-only Log entry for shared Google Docs (never clobbers collaborator edits).
 */
function appendProjectDocLog(docId, projectId, entryText, actorName) {
  if (!docId || !fileExists(docId) || !entryText) return { deltaAbs: 0, weight: 0 };
  const props = PropertiesService.getScriptProperties();
  const tz = props.getProperty('APP_TIME_ZONE') || DEFAULTS.TIME_ZONE;
  const dateDot = Utilities.formatDate(new Date(), tz, 'yyyy.MM.dd');
  const actor = actorName || 'Collaborator';
  const block = '\n--- ' + dateDot + ' · ' + actor + ' ---\n' + String(entryText).trim();

  const doc = DocumentApp.openById(docId);
  const tab = findTabByTitle(doc, 'Log');
  if (tab) {
    tab.asDocumentTab().getBody().appendParagraph(block);
  }
  doc.saveAndClose();

  const snapFolder = DriveApp.getFolderById(props.getProperty('SNAPSHOTS_FOLDER_ID'));
  const fullText = extractAllTabsText(DocumentApp.openById(docId));
  const prevText = readSnapshot(snapFolder, docId);
  const diff = computeTextDiff(prevText, fullText);
  writeSnapshot(snapFolder, docId, fullText);

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const nowIso = new Date().toISOString();
  ss.getSheetByName('Change_Log').appendRow([
    'ch_' + Date.now(),
    'batch_' + nowIso.slice(0, 13) + ':00Z',
    projectId || '',
    docId,
    nowIso,
    Math.max(0.8, diff.weight),
    actor + ' appended to [Log] (Δ' + diff.deltaAbs + ' chars)',
    actor,
    ''
  ]);
  return diff;
}

// ============================================================================
// 6. SNAPSHOT-DIFF SCRAPER, CROSS-DOC `>> #tag` ROUTER & HEADING JOURNAL ROUTER
// ============================================================================

function scrapeModifiedProjectDocs() {
  const props = PropertiesService.getScriptProperties();
  const lastRunIso = props.getProperty('LAST_SCRAPE_ISO') || new Date(Date.now() - 86400000).toISOString();
  const nowIso = new Date().toISOString();
  const tz = props.getProperty('APP_TIME_ZONE') || DEFAULTS.TIME_ZONE;
  const todayStr = Utilities.formatDate(new Date(), tz, 'yyyy.MM.dd');

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const changeSheet = ss.getSheetByName('Change_Log');
  const snapFolder = DriveApp.getFolderById(props.getProperty('SNAPSHOTS_FOLDER_ID'));
  const projects = readTabObjects('Projects').filter((p) => !p.deletedAt);

  const tagToProject = {};
  projects.forEach((p) => {
    if (p.primaryTag && p.docId) tagToProject[String(p.primaryTag).toLowerCase()] = p;
  });

  let updatedCount = 0;
  let crossRoutedCount = 0;

  projects.forEach((p) => {
    if (!p.docId || !fileExists(p.docId)) return;
    const file = DriveApp.getFileById(p.docId);
    if (file.getLastUpdated().toISOString() <= lastRunIso) return;

    const doc = DocumentApp.openById(p.docId);

    // Cross-Doc `>> #tag: note` extraction across all tabs of this Doc!
    doc.getTabs().forEach((tab) => {
      const body = tab.asDocumentTab().getBody();
      for (let i = 0; i < body.getNumChildren(); i++) {
        const el = body.getChild(i);
        if (el.getType() !== DocumentApp.ElementType.PARAGRAPH) continue;
        const para = el.asParagraph();
        const txt = para.getText();
        if (txt.indexOf('✓ [→') !== -1) continue;
        const m = txt.match(/^\s*>>\s*#([\w-]+)\s*:?\s*(.+)$/);
        if (!m) continue;
        const target = tagToProject[m[1].toLowerCase()];
        if (target && target.id !== p.id) {
          appendBlocksToDocTab(target.docId, 'Log', [{ isList: false, text: m[2].trim() }], todayStr + ' (from ' + p.title + ')');
          para.appendText('  ✓ [→ ' + target.title + ']');
          crossRoutedCount++;
        }
      }
    });
    doc.saveAndClose();

    const refreshed = DocumentApp.openById(p.docId);
    const fullText = extractAllTabsText(refreshed);
    const prevText = readSnapshot(snapFolder, p.docId);
    const diff = computeTextDiff(prevText, fullText);

    if (diff.deltaAbs > 0) {
      writeSnapshot(snapFolder, p.docId, fullText);
      changeSheet.appendRow([
        'ch_' + Date.now(),
        'batch_' + nowIso.slice(0, 13) + ':00Z',
        p.id,
        p.docId,
        nowIso,
        diff.weight,
        'Doc edit in ' + p.title + ' (Δ' + diff.deltaAbs + ' chars / ' + diff.docLen + ')',
        ''
      ]);
      updatedCount++;
    }
  });

  props.setProperty('LAST_SCRAPE_ISO', nowIso);
  return { scanned: projects.length, updatedCount, crossRoutedCount };
}

/**
 * Heading-Section & Bullet-Preserving Journal Tag Router!
 * Groups native Google Docs Headings (H1/H2/H3) OR Markdown `## Heading #tag` with all child paragraphs & bullets,
 * copies them cleanly into target Project Doc tabs (Log / Research / Milestones), and supports Stamp or Archive mode.
 */
function routeJournalInbox(overrideMode) {
  const props = PropertiesService.getScriptProperties();
  const journalDocId = props.getProperty('JOURNAL_DOC_ID');
  if (!journalDocId || !fileExists(journalDocId)) return { routedProjects: 0, routedBins: 0 };

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const routedSheet = ss.getSheetByName('Routed_Blocks');
  const projects = readTabObjects('Projects').filter((p) => !p.deletedAt);
  const mode = overrideMode || props.getProperty('JOURNAL_MODE') || DEFAULTS.JOURNAL_MODE;

  const tagToProject = {};
  projects.forEach((p) => {
    if (p.primaryTag && p.docId) tagToProject[String(p.primaryTag).toLowerCase()] = p;
  });

  const routedHashes = new Set(readTabObjects('Routed_Blocks').map((r) => String(r.hash)));
  const ideaBins = readTabObjects('Idea_Bins')
    .filter((r) => !r.deletedAt)
    .map((r) => ({
      id: r.id,
      tag: r.tag,
      suggestedCategory: r.suggestedCategory || 'Personal',
      snippets: safeJsonParse(r.snippetsJson, []),
      updatedAt: r.updatedAt || new Date().toISOString(),
      deletedAt: ''
    }));

  const journalDoc = DocumentApp.openById(journalDocId);
  const body = journalDoc.getBody();
  const tz = props.getProperty('APP_TIME_ZONE') || DEFAULTS.TIME_ZONE;
  const todayStr = Utilities.formatDate(new Date(), tz, 'yyyy.MM.dd');
  const nowIso = new Date().toISOString();

  // Segment body children into Heading sections or standalone paragraphs
  const sections = [];
  const totalChildren = body.getNumChildren();
  let idx = 0;

  while (idx < totalChildren) {
    const el = body.getChild(idx);
    const type = el.getType();
    if (type !== DocumentApp.ElementType.PARAGRAPH && type !== DocumentApp.ElementType.LIST_ITEM) {
      idx++;
      continue;
    }

    const txt = el.getText().trim();
    if (!txt || /^###\s+\d{4}[-.]\d{2}[-.]\d{2}/.test(txt)) {
      idx++;
      continue;
    }

    const isNativeHeading =
      type === DocumentApp.ElementType.PARAGRAPH &&
      el.asParagraph().getHeading() !== DocumentApp.ParagraphHeading.NORMAL;
    const isMdHeading = /^#{1,2}\s+/.test(txt);

    if (isNativeHeading || isMdHeading) {
      const elements = [el];
      const items = [{ isList: false, text: txt }];
      idx++;
      while (idx < totalChildren) {
        const next = body.getChild(idx);
        const nt = next.getType();
        if (nt === DocumentApp.ElementType.PARAGRAPH) {
          const nTxt = next.asParagraph().getText().trim();
          const nHead = next.asParagraph().getHeading() !== DocumentApp.ParagraphHeading.NORMAL;
          if (nHead || /^#{1,3}\s+/.test(nTxt)) break;
          if (nTxt) {
            elements.push(next);
            items.push({ isList: false, text: nTxt });
          }
          idx++;
        } else if (nt === DocumentApp.ElementType.LIST_ITEM) {
          const lTxt = next.asListItem().getText().trim();
          if (lTxt) {
            elements.push(next);
            items.push({ isList: true, text: lTxt });
          }
          idx++;
        } else {
          break;
        }
      }
      sections.push({ elements, items });
    } else {
      sections.push({
        elements: [el],
        items: [{ isList: type === DocumentApp.ElementType.LIST_ITEM, text: txt }]
      });
      idx++;
    }
  }

  let routedProjects = 0;
  let routedBins = 0;
  const archiveItems = [];
  const elementsToRemove = [];

  sections.forEach((sec) => {
    const fullText = sec.items.map((it) => it.text).join('\n');
    if (fullText.indexOf('✓ [→') !== -1) return;

    const tags = (fullText.match(/#([\w-]+)/g) || []).map((t) => t.slice(1).toLowerCase());
    if (tags.length === 0) return;

    const hash = computeHash(fullText);
    if (routedHashes.has(hash)) return;

    const matchedTag = tags.find((t) => Boolean(tagToProject[t]));
    if (matchedTag) {
      const target = tagToProject[matchedTag];
      const targetTab = tags.indexOf('research') !== -1 ? 'Research' : 'Log';
      appendBlocksToDocTab(target.docId, targetTab, sec.items, todayStr + ' (from Journal)');
      routedSheet.appendRow([hash, 'Journal_Inbox', target.id, target.title, targetTab, nowIso]);

      if (mode === 'archive') {
        archiveItems.push('[' + todayStr + ' → ' + target.title + ' · ' + targetTab + ']\n' + fullText);
        sec.elements.forEach((el) => elementsToRemove.push(el));
      } else {
        const lastEl = sec.elements[sec.elements.length - 1];
        lastEl.appendText('  ✓ [→ ' + target.title + ' · ' + targetTab + ']');
      }
      routedProjects++;
    } else {
      const newTag = tags.find((t) => ['research', 'milestone', 'inbox'].indexOf(t) === -1) || tags[0];
      let bin = ideaBins.find((b) => b.tag === newTag);
      if (!bin) {
        bin = { id: 'bin_' + Date.now() + '_' + routedBins, tag: newTag, suggestedCategory: 'Personal', snippets: [], updatedAt: nowIso, deletedAt: '' };
        ideaBins.unshift(bin);
      }
      bin.snippets.push({ id: hash, text: fullText, capturedAt: nowIso });
      bin.updatedAt = nowIso;
      routedSheet.appendRow([hash, 'Journal_Inbox', '', 'Bin #' + newTag, 'IdeaBin', nowIso]);

      if (mode === 'archive') {
        archiveItems.push('[' + todayStr + ' → Bin #' + newTag + ']\n' + fullText);
        sec.elements.forEach((el) => elementsToRemove.push(el));
      } else {
        const lastEl = sec.elements[sec.elements.length - 1];
        lastEl.appendText('  ✓ [→ Bin #' + newTag + ']');
      }
      routedBins++;
    }
  });

  // In archive mode, move routed elements to Archived tab (if present) or remove after logging
  if (mode === 'archive' && archiveItems.length > 0) {
    const archiveTab = findTabByTitle(journalDoc, 'Archived');
    if (archiveTab) {
      const aBody = archiveTab.asDocumentTab().getBody();
      archiveItems.forEach((txt) => aBody.appendParagraph(txt));
    }
    elementsToRemove.forEach((el) => {
      try {
        if (el.getParent().getNumChildren() > 1) el.removeFromParent();
        else el.clear();
      } catch (e) {}
    });
  }

  journalDoc.saveAndClose();

  if (routedBins > 0) {
    writeTabObjects(
      'Idea_Bins',
      ideaBins.map((b) => ({
        id: b.id,
        tag: b.tag,
        suggestedCategory: b.suggestedCategory,
        snippetsJson: JSON.stringify(b.snippets),
        updatedAt: b.updatedAt,
        deletedAt: ''
      }))
    );
  }
  return { routedProjects, routedBins, mode };
}

// ============================================================================
// 7. KIDS CALENDAR DRI ANALYZER + COMPANION BEFORE-END REMINDERS
// ============================================================================

function fetchUpcomingCalendarEvents(overrideTz) {
  const props = PropertiesService.getScriptProperties();
  const calId = props.getProperty('FAMILY_CALENDAR_ID') || DEFAULTS.FAMILY_CALENDAR_ID;
  const cal = CalendarApp.getCalendarById(calId) || CalendarApp.getDefaultCalendar();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + DEFAULTS.CALENDAR_LOOKAHEAD_HOURS * 3600000);
  const tz = overrideTz || props.getProperty('APP_TIME_ZONE') || DEFAULTS.TIME_ZONE;

  return cal
    .getEvents(start, end)
    .filter((ev) => (ev.getDescription() || '').indexOf('role:end_reminder') === -1 && !ev.isAllDayEvent())
    .map((ev) => {
      const desc = ev.getDescription() || '';
      const title = ev.getTitle() || '';
      const dropMatch = desc.match(/Dropoff\s*:\s*([^\r\n]+)/i);
      const pickMatch = desc.match(/Pickup\s*:\s*([^\r\n]+)/i);
      const isKids =
        Boolean(dropMatch || pickMatch) ||
        /\b(camp|soccer|school|pickup|dropoff|swim|piano|practice|kids)\b/i.test(title + ' ' + desc);

      return {
        id: ev.getId(),
        title,
        category: isKids ? 'kids' : 'work',
        startTime: Utilities.formatDate(ev.getStartTime(), tz, 'HH:mm'),
        endTime: Utilities.formatDate(ev.getEndTime(), tz, 'HH:mm'),
        dropoffDri: isKids ? (dropMatch ? dropMatch[1].trim() : 'Unassigned') : 'Me',
        pickupDri: isKids ? (pickMatch ? pickMatch[1].trim() : 'Unassigned') : 'N/A',
        remindBeforeStartMin: 15,
        remindBeforeEndMin: isKids ? DEFAULTS.DEFAULT_PICKUP_LEAD_MIN : 0,
        location: ev.getLocation() || ''
      };
    });
}

function updateCalendarEventDri(eventId, dropoffDri, pickupDri) {
  const props = PropertiesService.getScriptProperties();
  const calId = props.getProperty('FAMILY_CALENDAR_ID') || DEFAULTS.FAMILY_CALENDAR_ID;
  const cal = CalendarApp.getCalendarById(calId) || CalendarApp.getDefaultCalendar();
  const ev = cal.getEventById(eventId);
  if (!ev) return false;

  const desc = (ev.getDescription() || '')
    .replace(/Dropoff\s*:\s*[^\r\n]+\s*\n?/gi, '')
    .replace(/Pickup\s*:\s*[^\r\n]+\s*\n?/gi, '')
    .trim();

  const driLines = ['Dropoff: ' + (dropoffDri || 'Unassigned'), 'Pickup: ' + (pickupDri || 'Unassigned')].join('\n');
  ev.setDescription((desc ? desc + '\n\n' : '') + driLines);

  syncKidsCalendarEndReminders();
  return true;
}

function syncKidsCalendarEndReminders() {
  const props = PropertiesService.getScriptProperties();
  const calId = props.getProperty('FAMILY_CALENDAR_ID') || DEFAULTS.FAMILY_CALENDAR_ID;
  const cal = CalendarApp.getCalendarById(calId) || CalendarApp.getDefaultCalendar();
  const start = new Date();
  const end = new Date(start.getTime() + 72 * 3600000);
  const events = cal.getEvents(start, end);

  const myDriName = String(props.getProperty('MY_DRI_NAME') || 'Me').trim().toLowerCase();

  events.forEach((ev) => {
    const desc = ev.getDescription() || '';
    if (desc.indexOf('role:end_reminder') !== -1) return;

    const pickupMatch = desc.match(/Pickup\s*:\s*([^\r\n]+)/i);
    const marker = 'parentEventId:' + ev.getId();
    const leadMin = DEFAULTS.DEFAULT_PICKUP_LEAD_MIN;
    const reminderTime = new Date(ev.getEndTime().getTime() - leadMin * 60000);

    const existing = cal.getEvents(
      new Date(reminderTime.getTime() - 12 * 3600000),
      new Date(reminderTime.getTime() + 12 * 3600000),
      { search: marker }
    );

    const pickupVal = pickupMatch ? pickupMatch[1].trim().toLowerCase() : '';
    const isMyPickup = pickupVal && (pickupVal === myDriName || pickupVal === 'me');

    if (isMyPickup) {
      if (existing.length === 0) {
        const companion = cal.createEvent(
          '🔔 Pickup in ' + leadMin + 'm: ' + ev.getTitle(),
          reminderTime,
          reminderTime,
          { description: 'Auto-generated before-end reminder\nrole:end_reminder\n' + marker }
        );
        companion.addPopupReminder(0);
      } else {
        existing[0].setTime(reminderTime, reminderTime);
      }
    } else if (existing.length > 0) {
      existing.forEach((c) => c.deleteEvent());
    }
  });
}

// ============================================================================
// 8. HELPERS
// ============================================================================

function readTabObjects(tabName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);
  return data
    .slice(1)
    .filter((r) => r.some((v) => v !== ''))
    .map((row) => {
      const obj = {};
      headers.forEach((h, i) => (obj[h] = row[i]));
      return obj;
    });
}

function writeTabObjects(tabName, objects) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(tabName);
  const headers = SHEET_SCHEMAS[tabName];
  if (!sheet) sheet = ss.insertSheet(tabName);
  sheet.clearContents();
  const rows = [headers];
  objects.forEach((obj) => {
    rows.push(headers.map((h) => (obj[h] === undefined || obj[h] === null ? '' : obj[h])));
  });
  sheet.getRange(1, 1, rows.length, headers.length).setValues(rows);
  sheet.setFrozenRows(1);
}

function getOrCreateSubfolder(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function fileExists(fileId) {
  try {
    return !DriveApp.getFileById(fileId).isTrashed();
  } catch (e) {
    return false;
  }
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return typeof str === 'string' ? JSON.parse(str) : str;
  } catch (e) {
    return fallback;
  }
}

function findTabByTitle(doc, targetTitle) {
  const tabs = doc.getTabs();
  for (let i = 0; i < tabs.length; i++) {
    if (tabs[i].getTitle().toLowerCase() === targetTitle.toLowerCase()) return tabs[i];
  }
  return tabs.length > 0 ? tabs[0] : null;
}

function readDocTabsMap(docId) {
  const doc = DocumentApp.openById(docId);
  const map = { Summary: '', Milestones: '', Log: '', Research: '' };
  const tabs = doc.getTabs();
  tabs.forEach((t, idx) => {
    const title = t.getTitle();
    const txt = t.asDocumentTab().getBody().getText();
    if (map.hasOwnProperty(title)) {
      map[title] = txt;
    } else if (idx === 0 && !map.Summary) {
      map.Summary = txt;
    }
  });
  return map;
}

function extractAllTabsText(doc) {
  return doc
    .getTabs()
    .map((t) => '[TAB:' + t.getTitle() + ']\n' + t.asDocumentTab().getBody().getText())
    .join('\n\n');
}

function appendBlocksToDocTab(docId, tabTitle, items, headerLabel) {
  const doc = DocumentApp.openById(docId);
  const tab = findTabByTitle(doc, tabTitle);
  if (tab) {
    const body = tab.asDocumentTab().getBody();
    body.appendParagraph('\n--- ' + headerLabel + ' ---');
    items.forEach((it) => {
      if (it.isList) body.appendListItem(it.text);
      else body.appendParagraph(it.text);
    });
  }
  doc.saveAndClose();
}

function readSnapshot(folder, docId) {
  const files = folder.getFilesByName(docId + '.txt');
  return files.hasNext() ? files.next().getBlob().getDataAsString() : '';
}

function writeSnapshot(folder, docId, text) {
  const files = folder.getFilesByName(docId + '.txt');
  if (files.hasNext()) {
    files.next().setContent(text);
  } else {
    folder.createFile(docId + '.txt', text, MimeType.PLAIN_TEXT);
  }
}

function computeTextDiff(oldText, newText) {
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
  const deltaAbs = Math.max(0, oldEnd - start + 1) + Math.max(0, newEnd - start + 1);
  const docLen = Math.max(1, newText.length);
  const relFactor = Math.min(1, deltaAbs / (0.05 * Math.max(docLen, 500)));
  const weight = Number((Math.log(1 + deltaAbs) * (0.4 + 0.6 * relFactor)).toFixed(3));
  return { deltaAbs, docLen, weight };
}

function computeHash(str) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, str);
  return Utilities.base64EncodeWebSafe(bytes).slice(0, 12);
}

/**
 * Safely normalizes Google Sheets Date objects, yyyy-MM-dd, yyyy.MM.dd, or truncated
 * "Fri Jun 12" strings into canonical `yyyy.MM.dd` without ever corrupting the year!
 */
function normalizeDateDot(val, tz) {
  if (val === null || val === undefined || val === '') return '';
  const zone = tz || PropertiesService.getScriptProperties().getProperty('APP_TIME_ZONE') || DEFAULTS.TIME_ZONE;
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, zone, 'yyyy.MM.dd');
  }
  const s = String(val).trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
  if (m) {
    return m[1] + '.' + ('0' + m[2]).slice(-2) + '.' + ('0' + m[3]).slice(-2);
  }
  // Repair truncated Date.toString().slice(0,10) like "Fri Jun 12"
  const months = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
  const tr = s.match(/^(?:[A-Za-z]{3}\s+)?([A-Za-z]{3})\s+(\d{1,2})(?:\s+(\d{4}))?/);
  if (tr && months[tr[1].toLowerCase()]) {
    const yr = tr[3] || Utilities.formatDate(new Date(), zone, 'yyyy');
    return yr + '.' + months[tr[1].toLowerCase()] + '.' + ('0' + tr[2]).slice(-2);
  }
  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, zone, 'yyyy.MM.dd');
  }
  return '';
}

function normalizeIsoTimestamp(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (!val) return new Date().toISOString();
  return String(val);
}
