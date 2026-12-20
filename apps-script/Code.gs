/**
 * ProjTodo — Google Apps Script Backend & Web App Bridge (Code.gs) — Path A
 *
 * Zero Google Cloud Console / OAuth verification required!
 * Runs inside your own Google Account as:
 *   1. 1-Click Workspace Bootstrapper (`bootstrapWorkspace`)
 *   2. Scheduled 10-min Background Scraper, Snapshot Differ, Journal Router & Calendar End-Reminder Sync
 *   3. Authenticated Web App JSON API (`doGet` / `doPost`) for the Chrome & Android PWA
 *
 * QUICK SETUP (~5 MINUTES):
 *   1. Create a blank Google Sheet named `ProjTodo_Master` in Google Drive (e.g., inside a `ProjTodo` folder).
 *   2. Open Extensions -> Apps Script, delete any default code, and paste this entire file.
 *   3. Save (Ctrl+S), choose `bootstrapWorkspace` in the toolbar dropdown, and click Run.
 *      - Authorize permissions when prompted.
 *      - Open Execution Log at the bottom to copy your generated `SYNC_TOKEN` and open your new `Project_Template` Doc
 *        to add the 4 native Google Docs tabs: Summary, Milestones, Log, Research.
 *   4. Click Deploy -> New deployment -> Type: Web app:
 *      - Execute as: Me
 *      - Who has access: Anyone  (protected by your 32-char SYNC_TOKEN!)
 *      - Copy the Web App URL (ends in /exec).
 *   5. Run `installTriggers` once from the toolbar to enable 10-minute background scraping.
 *   6. Paste the Web App URL + SYNC_TOKEN into ProjTodo's "COTS Sync" tab!
 */

const DEFAULTS = {
  FAMILY_CALENDAR_ID: 'primary',
  JOURNAL_MODE: 'stamp', // 'stamp' | 'archive'
  DEFAULT_PICKUP_LEAD_MIN: 15,
  CALENDAR_LOOKAHEAD_HOURS: 48
};

const SHEET_SCHEMAS = {
  Projects: [
    'id', 'title', 'category', 'primaryTag', 'tagsJson', 'status',
    'priority', 'manualBoost', 'dueAt', 'lexorank', 'docId', 'docUrl', 'linksJson', 'createdAt'
  ],
  Tasks: [
    'id', 'projectId', 'title', 'status', 'activeMin', 'passiveMin',
    'executionMode', 'dueAt', 'lexorank'
  ],
  Pantry_Items: ['id', 'name', 'category', 'state', 'lastBoughtAt', 'medianCycleDays'],
  Periodic_Tasks: ['id', 'title', 'cadenceDays', 'leadWindowDays', 'nextDueAt', 'lastCompletedAt'],
  Nags: ['id', 'title', 'done', 'createdAt'],
  Flagged_Emails: ['id', 'account', 'from', 'subject', 'receivedAt', 'url', 'done'],
  Friends: ['id', 'name', 'email', 'targetCadenceDays', 'lastContactedAt', 'note'],
  Completions_Log: ['id', 'itemId', 'itemTitle', 'projectId', 'category', 'completedAt', 'source'],
  Change_Log: ['id', 'batchId', 'projectId', 'entityId', 'timestamp', 'changeWeight', 'summary', 'revertedAt'],
  Attention_Log: ['id', 'projectId', 'openedAt', 'dwellSec'],
  Idea_Bins: ['id', 'tag', 'suggestedCategory', 'snippetsJson'],
  Routed_Blocks: ['hash', 'source', 'targetProjectId', 'targetTitle', 'targetTab', 'routedAt']
};

// ============================================================================
// 1. ONE-CLICK WORKSPACE BOOTSTRAPPER
// ============================================================================

function bootstrapWorkspace() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const props = PropertiesService.getScriptProperties();

  // Create or find parent folder next to this spreadsheet
  const ssFile = DriveApp.getFileById(ss.getId());
  const parents = ssFile.getParents();
  const rootFolder = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();

  const projectsFolder = getOrCreateSubfolder(rootFolder, 'Projects');
  const templatesFolder = getOrCreateSubfolder(rootFolder, '_Templates');
  const snapshotsFolder = getOrCreateSubfolder(rootFolder, '.snapshots');

  // Create Project_Template doc if missing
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
      const f = DriveApp.getFileById(doc.getId());
      f.moveTo(templatesFolder);
      templateDocId = doc.getId();
    }
  }

  // Create Journal_Inbox doc if missing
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
      const f = DriveApp.getFileById(doc.getId());
      f.moveTo(rootFolder);
      journalDocId = doc.getId();
    }
  }

  // Ensure every canonical tab exists with exact headers
  Object.keys(SHEET_SCHEMAS).forEach((tabName) => {
    let sheet = ss.getSheetByName(tabName);
    if (!sheet) {
      sheet = ss.insertSheet(tabName);
    }
    const headers = SHEET_SCHEMAS[tabName];
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  });

  // Remove empty default Sheet1 if other tabs exist
  const defaultSheet = ss.getSheetByName('Sheet1');
  if (defaultSheet && ss.getSheets().length > 1 && defaultSheet.getLastRow() === 0) {
    ss.deleteSheet(defaultSheet);
  }

  // Generate high-entropy SYNC_TOKEN if missing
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
  Logger.log('ProjTodo Workspace Bootstrapped Successfully!');
  Logger.log('Master Sheet ID:    ' + ss.getId());
  Logger.log('SYNC_TOKEN:         ' + syncToken);
  Logger.log('Project_Template:   https://docs.google.com/document/d/' + templateDocId + '/edit');
  Logger.log('Journal_Inbox:      https://docs.google.com/document/d/' + journalDocId + '/edit');
  Logger.log('Projects Folder:    https://drive.google.com/drive/folders/' + projectsFolder.getId());
  Logger.log('----------------------------------------------------');
  Logger.log('NEXT STEPS:');
  Logger.log('1) Open Project_Template above and add 4 Google Docs tabs named: Summary, Milestones, Log, Research');
  Logger.log('2) Click Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone)');
  Logger.log('3) Copy the Web App URL and SYNC_TOKEN into ProjTodo -> COTS Sync tab!');
  Logger.log('4) Run installTriggers() once to start 10-minute background scraping.');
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
}

// ============================================================================
// 2. WEB APP JSON BRIDGE (doGet / doPost) — ZERO-PREFLIGHT CORS COMPATIBLE
// ============================================================================

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (!verifyToken(params.token)) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid SYNC_TOKEN' });
    }

    const action = params.action || 'ping';
    if (action === 'ping') {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const props = PropertiesService.getScriptProperties();
      return jsonResponse({
        ok: true,
        sheetName: ss.getName(),
        sheetId: ss.getId(),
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
      return jsonResponse({ ok: true, data: buildFullPullPayload() });
    }

    return jsonResponse({ ok: false, error: 'Unknown GET action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.stack ? err.message : err) });
  }
}

function doPost(e) {
  try {
    const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (!verifyToken(body.token)) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid SYNC_TOKEN' });
    }

    const action = body.action;
    const payload = body.payload || {};

    if (action === 'push_state') {
      applyPushState(payload);
      return jsonResponse({ ok: true, syncedAt: new Date().toISOString() });
    }

    if (action === 'create_project_doc') {
      const created = createProjectFromTemplate(
        payload.title || 'Untitled Project',
        payload.category || 'Personal',
        payload.primaryTag || '',
        payload.dueAt || '',
        payload.summary || '',
        payload.initialLog || '',
        payload.priority || 0.5
      );
      return jsonResponse({ ok: true, project: created });
    }

    if (action === 'update_doc_tab') {
      const diff = updateProjectDocTab(payload.docId, payload.projectId, payload.tabName, payload.text);
      return jsonResponse({ ok: true, diff });
    }

    if (action === 'update_calendar_dri') {
      const updated = updateCalendarEventDri(payload.eventId, payload.dropoffDri, payload.pickupDri);
      return jsonResponse({ ok: true, updated });
    }

    if (action === 'run_scraper') {
      const scrapeRes = scrapeModifiedProjectDocs();
      const routeRes = routeJournalInbox();
      syncKidsCalendarEndReminders();
      return jsonResponse({
        ok: true,
        scrapeRes,
        routeRes,
        data: buildFullPullPayload()
      });
    }

    return jsonResponse({ ok: false, error: 'Unknown POST action: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.stack ? err.message : err) });
  }
}

function verifyToken(candidate) {
  const expected = PropertiesService.getScriptProperties().getProperty('SYNC_TOKEN');
  return Boolean(expected && candidate && String(candidate) === String(expected));
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ============================================================================
// 3. PULL / PUSH STATE SERIALIZATION (SHEETS + DOCS + CALENDAR)
// ============================================================================

function buildFullPullPayload() {
  const props = PropertiesService.getScriptProperties();

  const projects = readTabObjects('Projects').map((row) => {
    const tags = safeJsonParse(row.tagsJson, row.primaryTag ? [row.primaryTag] : []);
    const links = safeJsonParse(row.linksJson, []);
    let tabs = { Summary: '', Milestones: '', Log: '', Research: '' };
    if (row.docId && fileExists(row.docId)) {
      try {
        tabs = readDocTabsMap(row.docId);
      } catch (e) {
        // Fallback if doc temporarily inaccessible
      }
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
      dueAt: row.dueAt ? String(row.dueAt).slice(0, 10) : null,
      lexorank: Number(row.lexorank) || 1000,
      docId: row.docId ? String(row.docId) : '',
      docUrl: String(row.docUrl || ''),
      links: links.length ? links : row.docUrl ? [{ type: 'gdoc', label: row.title + ' (Doc)', url: row.docUrl }] : [],
      createdAt: String(row.createdAt || new Date().toISOString()),
      tabs
    };
  });

  const tasks = readTabObjects('Tasks').map((r) => ({
    id: String(r.id),
    projectId: String(r.projectId || ''),
    title: String(r.title || ''),
    status: String(r.status || 'todo'),
    activeMin: Number(r.activeMin) || 15,
    passiveMin: Number(r.passiveMin) || 0,
    executionMode: String(r.executionMode || 'focused'),
    dueAt: r.dueAt ? String(r.dueAt).slice(0, 10) : null,
    lexorank: Number(r.lexorank) || 1000
  }));

  const pantryItems = readTabObjects('Pantry_Items').map((r) => ({
    id: String(r.id),
    name: String(r.name || ''),
    category: String(r.category || 'Groceries'),
    state: String(r.state || 'STOCKED'),
    lastBoughtAt: String(r.lastBoughtAt || new Date().toISOString()),
    medianCycleDays: Number(r.medianCycleDays) || 7
  }));

  const periodicTasks = readTabObjects('Periodic_Tasks').map((r) => ({
    id: String(r.id),
    title: String(r.title || ''),
    cadenceDays: Number(r.cadenceDays) || 7,
    leadWindowDays: Number(r.leadWindowDays) || 2,
    nextDueAt: String(r.nextDueAt || new Date().toISOString().slice(0, 10)).slice(0, 10),
    lastCompletedAt: String(r.lastCompletedAt || new Date().toISOString())
  }));

  const nags = readTabObjects('Nags').map((r) => ({
    id: String(r.id),
    title: String(r.title || ''),
    done: String(r.done).toLowerCase() === 'true' || r.done === true,
    createdAt: String(r.createdAt || new Date().toISOString())
  }));

  const flaggedEmails = readTabObjects('Flagged_Emails').map((r) => ({
    id: String(r.id),
    account: String(r.account || 'Personal'),
    from: String(r.from || ''),
    subject: String(r.subject || ''),
    receivedAt: String(r.receivedAt || new Date().toISOString()),
    url: String(r.url || 'https://mail.google.com'),
    done: String(r.done).toLowerCase() === 'true' || r.done === true
  }));

  const friends = readTabObjects('Friends').map((r) => ({
    id: String(r.id),
    name: String(r.name || ''),
    email: String(r.email || ''),
    targetCadenceDays: Number(r.targetCadenceDays) || 60,
    lastContactedAt: String(r.lastContactedAt || new Date().toISOString()),
    note: String(r.note || '')
  }));

  const completionsLog = readTabObjects('Completions_Log').map((r) => ({
    id: String(r.id),
    itemId: String(r.itemId || ''),
    itemTitle: String(r.itemTitle || ''),
    projectId: r.projectId ? String(r.projectId) : null,
    category: String(r.category || 'Task'),
    completedAt: String(r.completedAt || new Date().toISOString()),
    source: String(r.source || 'app')
  }));

  const changeLog = readTabObjects('Change_Log').map((r) => ({
    id: String(r.id),
    batchId: String(r.batchId || ''),
    projectId: String(r.projectId || ''),
    entityId: String(r.entityId || ''),
    timestamp: String(r.timestamp || new Date().toISOString()),
    changeWeight: Number(r.changeWeight) || 0.5,
    summary: String(r.summary || ''),
    revertedAt: r.revertedAt ? String(r.revertedAt) : null
  }));

  const attentionLog = readTabObjects('Attention_Log').map((r) => ({
    id: String(r.id),
    projectId: String(r.projectId || ''),
    openedAt: String(r.openedAt || new Date().toISOString()),
    dwellSec: Number(r.dwellSec) || 15
  }));

  const ideaBins = readTabObjects('Idea_Bins').map((r) => ({
    id: String(r.id),
    tag: String(r.tag || ''),
    suggestedCategory: String(r.suggestedCategory || 'Personal'),
    snippets: safeJsonParse(r.snippetsJson, [])
  }));

  const routedBlocks = readTabObjects('Routed_Blocks').map((r) => ({
    hash: String(r.hash),
    source: String(r.source || 'Journal_Inbox'),
    targetProjectId: r.targetProjectId ? String(r.targetProjectId) : null,
    targetTitle: String(r.targetTitle || ''),
    targetTab: String(r.targetTab || 'Log'),
    routedAt: String(r.routedAt || new Date().toISOString())
  }));

  // Live Journal_Inbox.gdoc text
  let journalText = '';
  const journalDocId = props.getProperty('JOURNAL_DOC_ID');
  if (journalDocId && fileExists(journalDocId)) {
    journalText = DocumentApp.openById(journalDocId).getBody().getText();
  }

  // Live Upcoming Calendar Events (Today + Next 48h)
  const calendarEvents = fetchUpcomingCalendarEvents();

  return {
    projects,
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
    syncedAt: new Date().toISOString()
  };
}

function applyPushState(payload) {
  const props = PropertiesService.getScriptProperties();

  if (Array.isArray(payload.projects)) {
    writeTabObjects(
      'Projects',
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
        createdAt: p.createdAt || new Date().toISOString()
      }))
    );
  }

  if (Array.isArray(payload.tasks)) writeTabObjects('Tasks', payload.tasks);
  if (Array.isArray(payload.pantryItems)) writeTabObjects('Pantry_Items', payload.pantryItems);
  if (Array.isArray(payload.periodicTasks)) writeTabObjects('Periodic_Tasks', payload.periodicTasks);
  if (Array.isArray(payload.nags)) writeTabObjects('Nags', payload.nags);
  if (Array.isArray(payload.flaggedEmails)) writeTabObjects('Flagged_Emails', payload.flaggedEmails);
  if (Array.isArray(payload.friends)) writeTabObjects('Friends', payload.friends);
  if (Array.isArray(payload.completionsLog)) writeTabObjects('Completions_Log', payload.completionsLog);
  if (Array.isArray(payload.changeLog)) writeTabObjects('Change_Log', payload.changeLog);
  if (Array.isArray(payload.attentionLog)) writeTabObjects('Attention_Log', payload.attentionLog);
  if (Array.isArray(payload.routedBlocks)) writeTabObjects('Routed_Blocks', payload.routedBlocks);

  if (Array.isArray(payload.ideaBins)) {
    writeTabObjects(
      'Idea_Bins',
      payload.ideaBins.map((b) => ({
        id: b.id,
        tag: b.tag,
        suggestedCategory: b.suggestedCategory || 'Personal',
        snippetsJson: JSON.stringify(b.snippets || [])
      }))
    );
  }

  if (typeof payload.journalText === 'string' && payload.pushJournal) {
    const journalDocId = props.getProperty('JOURNAL_DOC_ID');
    if (journalDocId && fileExists(journalDocId)) {
      const doc = DocumentApp.openById(journalDocId);
      doc.getBody().setText(payload.journalText);
      doc.saveAndClose();
    }
  }
}

// ============================================================================
// 4. 4-TAB DOC TEMPLATE CLONER & TAB UPDATER
// ============================================================================

function createProjectFromTemplate(title, category, primaryTag, dueIso, summary, initialLog, priority) {
  const props = PropertiesService.getScriptProperties();
  const folder = DriveApp.getFolderById(props.getProperty('PROJECTS_FOLDER_ID'));
  const templateId = props.getProperty('TEMPLATE_DOC_ID');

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

  const createdAt = new Date().toISOString();
  const tabs = readDocTabsMap(docId);

  // Seed initial snapshot so future edits measure true diff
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
    createdAt,
    tabs
  };

  // Append row to Projects sheet
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Projects');
  sheet.appendRow([
    project.id, project.title, project.category, project.primaryTag,
    JSON.stringify(project.tags), project.status, project.priority, project.manualBoost,
    project.dueAt || '', project.lexorank, project.docId, project.docUrl,
    JSON.stringify(project.links), project.createdAt
  ]);

  return project;
}

function updateProjectDocTab(docId, projectId, tabName, newText) {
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
      ''
    ]);
  }
  return diff;
}

// ============================================================================
// 5. BACKGROUND SNAPSHOT-DIFF SCRAPER & JOURNAL ROUTER
// ============================================================================

function scrapeModifiedProjectDocs() {
  const props = PropertiesService.getScriptProperties();
  const lastRunIso = props.getProperty('LAST_SCRAPE_ISO') || new Date(Date.now() - 86400000).toISOString();
  const nowIso = new Date().toISOString();

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const changeSheet = ss.getSheetByName('Change_Log');
  const snapFolder = DriveApp.getFolderById(props.getProperty('SNAPSHOTS_FOLDER_ID'));
  const projects = readTabObjects('Projects');

  let updatedCount = 0;
  projects.forEach((p) => {
    if (!p.docId || !fileExists(p.docId)) return;
    const file = DriveApp.getFileById(p.docId);
    if (file.getLastUpdated().toISOString() <= lastRunIso) return;

    const doc = DocumentApp.openById(p.docId);
    const fullText = extractAllTabsText(doc);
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
        'Doc edit detected in ' + p.title + ' (Δ' + diff.deltaAbs + ' chars / ' + diff.docLen + ')',
        ''
      ]);
      updatedCount++;
    }
  });

  props.setProperty('LAST_SCRAPE_ISO', nowIso);
  return { scanned: projects.length, updatedCount };
}

function routeJournalInbox() {
  const props = PropertiesService.getScriptProperties();
  const journalDocId = props.getProperty('JOURNAL_DOC_ID');
  if (!journalDocId || !fileExists(journalDocId)) return { routedProjects: 0, routedBins: 0 };

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const routedSheet = ss.getSheetByName('Routed_Blocks');
  const projects = readTabObjects('Projects');
  const mode = props.getProperty('JOURNAL_MODE') || DEFAULTS.JOURNAL_MODE;

  const tagToProject = {};
  projects.forEach((p) => {
    if (p.primaryTag && p.docId) tagToProject[String(p.primaryTag).toLowerCase()] = p;
  });

  const routedHashes = new Set(readTabObjects('Routed_Blocks').map((r) => String(r.hash)));
  const ideaBins = readTabObjects('Idea_Bins').map((r) => ({
    id: r.id,
    tag: r.tag,
    suggestedCategory: r.suggestedCategory || 'Personal',
    snippets: safeJsonParse(r.snippetsJson, [])
  }));

  const journalDoc = DocumentApp.openById(journalDocId);
  const body = journalDoc.getBody();
  const todayStr = new Date().toISOString().slice(0, 10);
  let routedProjects = 0;
  let routedBins = 0;

  for (let i = 0; i < body.getNumChildren(); i++) {
    const el = body.getChild(i);
    if (el.getType() !== DocumentApp.ElementType.PARAGRAPH) continue;
    const p = el.asParagraph();
    const text = p.getText().trim();
    if (!text || text.indexOf('✓ [→') !== -1 || /^###\s+\d{4}/.test(text)) continue;

    const tags = (text.match(/#([\w-]+)/g) || []).map((t) => t.slice(1).toLowerCase());
    if (tags.length === 0) continue;

    const hash = computeHash(text);
    if (routedHashes.has(hash)) continue;

    const matchedTag = tags.find((t) => Boolean(tagToProject[t]));
    if (matchedTag) {
      const target = tagToProject[matchedTag];
      const targetTab = tags.indexOf('research') !== -1 ? 'Research' : 'Log';
      appendToDocTab(target.docId, targetTab, '\n--- ' + todayStr + ' (from Journal) ---\n' + text);
      routedSheet.appendRow([hash, 'Journal_Inbox', target.id, target.title, targetTab, new Date().toISOString()]);
      if (mode === 'stamp') p.appendText('  ✓ [→ ' + target.title + ' · ' + targetTab + ']');
      routedProjects++;
    } else {
      const newTag = tags[0];
      let bin = ideaBins.find((b) => b.tag === newTag);
      if (!bin) {
        bin = { id: 'bin_' + Date.now(), tag: newTag, suggestedCategory: 'Personal', snippets: [] };
        ideaBins.unshift(bin);
      }
      bin.snippets.push({ id: hash, text, capturedAt: new Date().toISOString() });
      routedSheet.appendRow([hash, 'Journal_Inbox', '', 'Bin #' + newTag, 'IdeaBin', new Date().toISOString()]);
      if (mode === 'stamp') p.appendText('  ✓ [→ Bin #' + newTag + ']');
      routedBins++;
    }
  }

  journalDoc.saveAndClose();

  if (routedBins > 0) {
    writeTabObjects(
      'Idea_Bins',
      ideaBins.map((b) => ({
        id: b.id,
        tag: b.tag,
        suggestedCategory: b.suggestedCategory,
        snippetsJson: JSON.stringify(b.snippets)
      }))
    );
  }
  return { routedProjects, routedBins };
}

// ============================================================================
// 6. KIDS CALENDAR DRI ANALYZER + COMPANION BEFORE-END REMINDERS
// ============================================================================

function fetchUpcomingCalendarEvents() {
  const props = PropertiesService.getScriptProperties();
  const calId = props.getProperty('FAMILY_CALENDAR_ID') || DEFAULTS.FAMILY_CALENDAR_ID;
  const cal = CalendarApp.getCalendarById(calId) || CalendarApp.getDefaultCalendar();
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + DEFAULTS.CALENDAR_LOOKAHEAD_HOURS * 3600000);
  const tz = Session.getScriptTimeZone();

  return cal
    .getEvents(start, end)
    .filter((ev) => (ev.getDescription() || '').indexOf('role:end_reminder') === -1 && !ev.isAllDayEvent())
    .map((ev) => {
      const desc = ev.getDescription() || '';
      const title = ev.getTitle() || '';
      const dropMatch = desc.match(/Dropoff\s*:\s*([A-Za-z]+)/i);
      const pickMatch = desc.match(/Pickup\s*:\s*([A-Za-z]+)/i);
      const isKids =
        Boolean(dropMatch || pickMatch) ||
        /\b(camp|soccer|school|pickup|dropoff|swim|piano|practice|kids)\b/i.test(title + ' ' + desc);

      return {
        id: ev.getId(),
        title,
        category: isKids ? 'kids' : 'work',
        startTime: Utilities.formatDate(ev.getStartTime(), tz, 'HH:mm'),
        endTime: Utilities.formatDate(ev.getEndTime(), tz, 'HH:mm'),
        dropoffDri: isKids ? (dropMatch ? dropMatch[1] : 'Unassigned') : 'Me',
        pickupDri: isKids ? (pickMatch ? pickMatch[1] : 'Unassigned') : 'N/A',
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

  let desc = (ev.getDescription() || '')
    .replace(/Dropoff\s*:\s*[A-Za-z]+\s*\n?/gi, '')
    .replace(/Pickup\s*:\s*[A-Za-z]+\s*\n?/gi, '')
    .trim();

  const driLines = ['Dropoff: ' + (dropoffDri || 'Unassigned'), 'Pickup: ' + (pickupDri || 'Unassigned')].join('\n');
  ev.setDescription((desc ? desc + '\n\n' : '') + driLines);

  // Immediately synchronize companion before-end pickup alarm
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

  events.forEach((ev) => {
    const desc = ev.getDescription() || '';
    if (desc.indexOf('role:end_reminder') !== -1) return;

    const pickupMatch = desc.match(/Pickup\s*:\s*([A-Za-z]+)/i);
    const marker = 'parentEventId:' + ev.getId();
    const leadMin = DEFAULTS.DEFAULT_PICKUP_LEAD_MIN;
    const reminderTime = new Date(ev.getEndTime().getTime() - leadMin * 60000);

    const existing = cal.getEvents(
      new Date(reminderTime.getTime() - 12 * 3600000),
      new Date(reminderTime.getTime() + 12 * 3600000),
      { search: marker }
    );

    if (pickupMatch && pickupMatch[1].toLowerCase() === 'me') {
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
      // Pickup DRI changed away from Me -> remove companion alarm from my calendar!
      existing.forEach((c) => c.deleteEvent());
    }
  });
}

// ============================================================================
// 7. HELPERS
// ============================================================================

function readTabObjects(tabName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(tabName);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(String);
  return data.slice(1).filter((r) => r.some((v) => v !== '')).map((row) => {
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

function appendToDocTab(docId, tabTitle, text) {
  const doc = DocumentApp.openById(docId);
  const tab = findTabByTitle(doc, tabTitle);
  if (tab) tab.asDocumentTab().getBody().appendParagraph(text);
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
