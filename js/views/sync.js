// Google Workspace COTS Sync (Path A: Apps Script Web App Bridge) & Portability Export

import { exportAsPortableJson, exportProjectsCsv } from '../db.js';
import { isSyncConfigured } from '../googleSync.js';
import { APP_VERSION, DEFAULT_TIME_ZONE, esc, formatZonedTime, SW_CACHE_VERSION, TIME_ZONE_OPTIONS } from '../ui.js';

let showToken = false;

export function renderSyncView(container, ctx) {
  const { state, syncStatus } = ctx;
  const configured = isSyncConfigured(state.settings);
  const busy = syncStatus.busy;
  const meta = state.settings.remoteMeta;
  const currentTz = state.settings.timeZone || DEFAULT_TIME_ZONE;
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
  const tzList = TIME_ZONE_OPTIONS.some((o) => o.value === currentTz)
    ? TIME_ZONE_OPTIONS
    : [{ value: currentTz, label: `Custom (${currentTz})` }, ...TIME_ZONE_OPTIONS];

  container.innerHTML = `
    <div class="toolbar">
      <div>
        <h1 style="margin:0;font-size:19px">☁ Google Workspace COTS Sync (Path A — Apps Script Bridge)</h1>
        <p class="muted small" style="margin:2px 0 0">
          Connect directly to your Google Drive, 4-Tab Docs, Sheets, Calendar, and Gmail with <strong>zero Google Cloud Console setup</strong>.
        </p>
      </div>
      <div class="toolbar-group">
        <button id="btn-export-csv" class="btn btn-secondary btn-sm">Export Projects CSV</button>
        <button id="btn-export-json" class="btn btn-secondary btn-sm">Export Portable JSON</button>
        <button id="btn-reset-demo" class="btn btn-danger btn-sm">Reset Demo Data</button>
      </div>
    </div>

    <div class="bento-grid">
      <!-- LEFT: Connection Form + Live Sync Controls + Activity Log -->
      <div class="bento-col">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🔗 Apps Script Web App Connection</h2>
            <span class="badge ${configured ? 'badge-success' : 'badge-warn'}">
              ${busy ? '⟳ Syncing...' : configured ? '● Path A Configured' : '○ Local IndexedDB Mode'}
            </span>
          </div>

          <form id="sync-config-form" class="form-grid">
            <label class="field">
              <span>Apps Script Web App URL (ends with <code>/exec</code>)</span>
              <input
                id="cfg-webapp-url"
                type="url"
                value="${esc(state.settings.webAppUrl || '')}"
                placeholder="https://script.google.com/macros/s/AKfycb.../exec"
              />
            </label>

            <label class="field">
              <span>Generated <code>SYNC_TOKEN</code> (from <code>bootstrapWorkspace()</code> Execution Log)</span>
              <div style="display:flex;gap:6px">
                <input
                  id="cfg-sync-token"
                  type="${showToken ? 'text' : 'password'}"
                  style="flex:1"
                  value="${esc(state.settings.syncToken || '')}"
                  placeholder="Paste your 44-char SYNC_TOKEN here"
                />
                <button type="button" id="btn-toggle-token" class="btn btn-sm btn-secondary">
                  ${showToken ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>

            <label class="field">
              <span>App Time Zone (default: Pacific Time — PST/PDT · dates displayed as <code>yyyy.mm.dd</code>)</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <select id="cfg-timezone" class="select" style="flex:1;min-width:220px">
                  ${tzList
                    .map(
                      (opt) =>
                        `<option value="${esc(opt.value)}" ${currentTz === opt.value ? 'selected' : ''}>${esc(opt.label)}</option>`
                    )
                    .join('')}
                </select>
                <button type="button" id="btn-use-browser-tz" class="btn btn-sm btn-secondary" title="Set to browser timezone (${esc(browserTz)})">
                  Use Device (${esc(browserTz.split('/').pop())})
                </button>
              </div>
            </label>

            <label class="inline-check">
              <input type="checkbox" id="cfg-auto-push" ${state.settings.autoPush !== false ? 'checked' : ''} />
              <span>Automatically push local edits to <code>ProjTodo_Master.gsheet</code> (debounced 2.5s; stays offline-safe in IndexedDB)</span>
            </label>

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:4px">
              <span class="muted small">Stored locally in this browser's IndexedDB only — never committed to git.</span>
              <button type="submit" class="btn btn-primary btn-sm">Save Connection</button>
            </div>
          </form>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">⚡ Live Two-Way Sync Actions</h2>
            <span class="muted small">
              ${state.settings.lastSyncedAt ? `Last sync: ${formatZonedTime(Date.parse(state.settings.lastSyncedAt), currentTz)}` : 'Not synced yet'}
            </span>
          </div>

          <div class="toolbar-group" style="margin-bottom:12px">
            <button id="btn-gas-ping" class="btn btn-secondary" ${!configured || busy ? 'disabled' : ''}>
              1. Test Connection (Ping)
            </button>
            ${
              configured
                ? `<a
                    href="${esc(state.settings.webAppUrl.trim() + (state.settings.webAppUrl.includes('?') ? '&' : '?') + 'action=ping&token=' + encodeURIComponent(state.settings.syncToken.trim()))}"
                    target="_blank"
                    rel="noopener"
                    class="btn btn-ghost btn-sm"
                    title="Open Ping endpoint directly in a new tab to diagnose CORS / deployment permissions"
                  >Direct Ping in Tab ↗</a>`
                : ''
            }
            <button id="btn-gas-pull" class="btn btn-primary" ${!configured || busy ? 'disabled' : ''}>
              ↓ Pull from Google (Sheets + Docs + Cal)
            </button>
            <button id="btn-gas-push" class="btn btn-secondary" ${!configured || busy ? 'disabled' : ''}>
              ↑ Push Local State → Google Sheets
            </button>
            <button id="btn-gas-scrape" class="btn btn-secondary" ${!configured || busy ? 'disabled' : ''}>
              ⚡ Run Remote Doc Scraper &amp; Journal Router
            </button>
            <button id="btn-gas-tasks" class="btn btn-secondary" ${!configured || busy ? 'disabled' : ''} title="Two-way sync Low Groceries with Google Tasks ('ProjTodo Groceries')">
              ☑ Sync Google Tasks (Groceries)
            </button>
            <button id="btn-gas-qr" class="btn btn-secondary" ${!configured ? 'disabled' : ''} title="Generate a local QR code to pair your Android phone in one scan">
              📱 Phone QR Setup
            </button>
          </div>

          ${
            meta
              ? `<div class="row-list small" style="margin-bottom:10px">
                  <div class="row-item">
                    <span>Connected Sheet: <strong>${esc(meta.sheetName)}</strong></span>
                    <div class="toolbar-group">
                      <span class="badge ${meta.tasksApiEnabled ? 'badge-success' : 'badge-warn'}">
                        ${meta.tasksApiEnabled ? '☑ Tasks API Active' : 'Tasks API: Enable in Services (+)'}
                      </span>
                      ${meta.journalDocUrl ? `<a href="${esc(meta.journalDocUrl)}" target="_blank" rel="noopener" class="btn btn-xs btn-ghost">Journal Doc ↗</a>` : ''}
                      ${meta.templateDocUrl ? `<a href="${esc(meta.templateDocUrl)}" target="_blank" rel="noopener" class="btn btn-xs btn-ghost">Template Doc ↗</a>` : ''}
                    </div>
                  </div>
                </div>`
              : ''
          }

          <div class="row-list small">
            ${
              syncStatus.logs.length === 0
                ? `<div class="muted">Save your Web App URL &amp; SYNC_TOKEN above, then click <strong>Test Connection</strong>.</div>`
                : syncStatus.logs
                    .slice(0, 6)
                    .map(
                      (entry) => `
                        <div class="row-item ${entry.ok ? '' : 'ramp-urgent'}">
                          <span>${entry.ok ? '✓' : '✕'} ${esc(entry.message)}</span>
                          <span class="muted">${esc(entry.time)}</span>
                        </div>
                      `
                    )
                    .join('')
            }
          </div>
        </section>
      </div>

      <!-- RIGHT: 5-Minute Setup Guide + Telemetry -->
      <div class="bento-col">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🚀 5-Minute Google Account Setup Guide</h2>
            <span class="badge badge-accent">No GCP Console Needed</span>
          </div>
          <ol class="small" style="padding-left:18px;margin:0;display:flex;flex-direction:column;gap:8px;color:var(--text-muted)">
            <li>
              In Google Drive, create a folder <code>ProjTodo</code> and inside it create a blank Google Sheet named <code>ProjTodo_Master</code>.
            </li>
            <li>
              Open <strong>Extensions → Apps Script</strong>, replace the default code with <code>apps-script/Code.gs</code> from this repo, and save.
            </li>
            <li>
              Select <code>bootstrapWorkspace</code> in the toolbar dropdown and click <strong>Run</strong> (approve Google Drive, Docs, Sheets &amp; Calendar permissions).
              <br/><em>This automatically creates all 12 Sheet tabs, Drive folders, <code>Journal_Inbox</code>, <code>Project_Template</code>, and your secret <code>SYNC_TOKEN</code>!</em>
            </li>
            <li>
              From the Execution Log, copy your <code>SYNC_TOKEN</code> and open the new <code>Project_Template</code> Doc once to add 4 native Google Docs tabs named <strong>Summary</strong>, <strong>Milestones</strong>, <strong>Log</strong>, and <strong>Research</strong>.
            </li>
            <li>
              Click <strong>Deploy → New deployment → Web app</strong> (Execute as: <strong>Me</strong> · Who has access: <strong>Anyone</strong>), copy the <code>/exec</code> URL, and paste it on the left. Run <code>installTriggers</code> once for 10-minute background scraping.
            </li>
            <li>
              <strong>First test tip:</strong> Click <strong>↑ Push Local State → Google Sheets</strong> to seed your live Sheet with this prototype's data, OR add your own Docs/Calendar events and click <strong>↓ Pull from Google</strong>!
            </li>
          </ol>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">☑ Phase 4: Google Tasks &amp; Multi-Inbox Gmail Setup</h2>
            <span class="badge badge-success">Personal @gmail.com Ready</span>
          </div>
          <div class="row-list small">
            <div class="row-item">
              <div>
                <strong>Bidirectional Groceries &amp; Project Checklists (Google Tasks API)</strong>
                <div class="muted">In Apps Script left sidebar click <strong>Services (+) → Google Tasks API → Add</strong>, run <code>bootstrapWorkspace</code> once to migrate columns, then <strong>Deploy → Manage deployments → Edit → New version</strong>. Now LOW groceries sync two-way with Android Google Tasks &amp; Google Assistant voice add!</div>
              </div>
            </div>
            <div class="row-item">
              <div>
                <strong>Multi-Inbox GTD Emails &amp; Friend Contact Auto-Detection</strong>
                <div class="muted">Deploy <code>apps-script/GmailCollector.gs</code> in each Gmail account (Personal, Work) with Editor access to <code>ProjTodo_Master</code> and run <code>installCollectorTrigger()</code>.</div>
              </div>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📊 Local IndexedDB Telemetry &amp; Build</h2>
            <button id="btn-force-refresh" class="btn btn-xs btn-secondary" title="Clear Service Worker cache and reload latest version">🔄 Force Update</button>
          </div>
          <div class="row-list small">
            <div class="row-item"><span>App Version / SW Cache</span><strong><code>${APP_VERSION}</code> · <code>${SW_CACHE_VERSION}</code></strong></div>
            <div class="row-item"><span>Projects (4-Tab Docs)</span><strong>${state.projects.length}</strong></div>
            <div class="row-item"><span>Actionable Steps</span><strong>${state.tasks.length}</strong></div>
            <div class="row-item"><span>Pantry Staples / Periodic Tasks</span><strong>${state.pantryItems.length} / ${state.periodicTasks.length}</strong></div>
            <div class="row-item"><span>Append-Only Completions</span><strong>${state.completionsLog.length}</strong></div>
            <div class="row-item"><span>Size-Weighted Change Events</span><strong>${state.changeLog.length}</strong></div>
            <div class="row-item"><span>1-Hour Coalesced Undo Batches</span><strong>${state.undoBatches.length}</strong></div>
          </div>
        </section>
      </div>
    </div>
  `;

  container.querySelector('#btn-export-csv')?.addEventListener('click', () => {
    exportProjectsCsv(state);
    ctx.toast('Exported ProjTodo_Projects_Sheet.csv');
  });

  container.querySelector('#btn-export-json')?.addEventListener('click', () => {
    exportAsPortableJson(state);
    ctx.toast('Exported portable JSON snapshot');
  });

  container.querySelector('#btn-reset-demo')?.addEventListener('click', () => {
    if (confirm('Reset local IndexedDB back to the 2026-06-12 demo dataset? (Your Web App URL & token will be kept.)')) {
      ctx.resetDemoState();
    }
  });

  container.querySelector('#btn-force-refresh')?.addEventListener('click', () => ctx.forceRefreshApp());

  container.querySelector('#btn-toggle-token')?.addEventListener('click', () => {
    showToken = !showToken;
    renderSyncView(container, ctx);
  });

  container.querySelector('#btn-use-browser-tz')?.addEventListener('click', () => {
    const sel = container.querySelector('#cfg-timezone');
    if (sel) {
      if (![...sel.options].some((o) => o.value === browserTz)) {
        const opt = document.createElement('option');
        opt.value = browserTz;
        opt.textContent = `Device (${browserTz})`;
        sel.prepend(opt);
      }
      sel.value = browserTz;
    }
  });

  container.querySelector('#sync-config-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    state.settings.webAppUrl = container.querySelector('#cfg-webapp-url').value.trim();
    state.settings.syncToken = container.querySelector('#cfg-sync-token').value.trim();
    state.settings.timeZone = container.querySelector('#cfg-timezone').value || DEFAULT_TIME_ZONE;
    state.settings.autoPush = container.querySelector('#cfg-auto-push').checked;
    ctx.persistAndRender(`Saved settings (Time Zone: ${state.settings.timeZone})`, { skipAutoPush: true });
  });

  container.querySelector('#btn-gas-ping')?.addEventListener('click', () => ctx.testGoogleConnection());
  container.querySelector('#btn-gas-pull')?.addEventListener('click', () => ctx.pullGoogleData());
  container.querySelector('#btn-gas-push')?.addEventListener('click', () => ctx.pushGoogleData({ pushJournal: true }));
  container.querySelector('#btn-gas-scrape')?.addEventListener('click', () => ctx.runGoogleScraper());
  container.querySelector('#btn-gas-tasks')?.addEventListener('click', () => ctx.syncGoogleTasks());
  container.querySelector('#btn-gas-qr')?.addEventListener('click', () => ctx.openPhonePairingQr());
}
