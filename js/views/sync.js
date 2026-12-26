// Google Workspace COTS Sync (Path A: Federated Personal + Shared Hubs) & Portability Export

import { exportAsPortableJson, exportProjectsCsv } from '../db.js';
import { isSyncConfigured } from '../googleSync.js';
import { getPersonalHub, getSharedHubs, isHubConfigured } from '../hubs.js';
import { APP_VERSION, DEFAULT_TIME_ZONE, esc, formatZonedTime, SW_CACHE_VERSION, TIME_ZONE_OPTIONS } from '../ui.js';

let showToken = false;
let showAddSharedHub = false;

export function renderSyncView(container, ctx) {
  const { state, syncStatus } = ctx;
  const personalHub = getPersonalHub(state);
  const sharedHubs = getSharedHubs(state);
  const configured = isSyncConfigured(state.settings);
  const personalConfigured = isHubConfigured(personalHub);
  const busy = syncStatus.busy;
  const meta = personalHub.remoteMeta || state.settings.remoteMeta;
  const currentTz = state.settings.timeZone || DEFAULT_TIME_ZONE;
  const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
  const tzList = TIME_ZONE_OPTIONS.some((o) => o.value === currentTz)
    ? TIME_ZONE_OPTIONS
    : [{ value: currentTz, label: `Custom (${currentTz})` }, ...TIME_ZONE_OPTIONS];

  const displayName = state.settings.userProfile?.displayName || 'Me';
  const collabsCsv = (state.settings.userProfile?.collaborators || ['Partner']).join(', ');

  container.innerHTML = `
    <div class="toolbar">
      <div>
        <h1 style="margin:0;font-size:19px">☁ Google Workspace COTS Sync (Federated Personal + Shared Hubs)</h1>
        <p class="muted small" style="margin:2px 0 0">
          Keep private projects in your own Google Sheet &amp; Drive, and connect 1+ <strong>Shared Hubs</strong> for family or team projects.
        </p>
      </div>
      <div class="toolbar-group">
        <button id="btn-export-csv" class="btn btn-secondary btn-sm">Export Projects CSV</button>
        <button id="btn-export-json" class="btn btn-secondary btn-sm">Export Portable JSON</button>
        <button id="btn-reset-demo" class="btn btn-danger btn-sm">Reset Demo Data</button>
      </div>
    </div>

    <div class="bento-grid">
      <!-- LEFT: Personal Hub + Shared Hubs + Live Sync Actions -->
      <div class="bento-col">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🔒 Personal Hub (Private Sheet) &amp; Profile</h2>
            <span class="badge ${personalConfigured ? 'badge-success' : 'badge-warn'}">
              ${busy ? '⟳ Syncing...' : personalConfigured ? '● Connected' : '○ Local Mode'}
            </span>
          </div>

          <form id="sync-config-form" class="form-grid">
            <div class="field-row">
              <label class="field">
                <span>Your Name (DRI alarms &amp; edit attribution)</span>
                <input
                  id="cfg-display-name"
                  type="text"
                  value="${esc(displayName)}"
                  placeholder="e.g. Stuart"
                />
              </label>
              <label class="field">
                <span>Collaborators (comma-separated, for DRI cycling)</span>
                <input
                  id="cfg-collaborators"
                  type="text"
                  value="${esc(collabsCsv)}"
                  placeholder="e.g. Alex, Sam"
                />
              </label>
            </div>

            <label class="field">
              <span>Personal Hub Web App URL (ends with <code>/exec</code>)</span>
              <input
                id="cfg-webapp-url"
                type="url"
                value="${esc(personalHub.webAppUrl || '')}"
                placeholder="https://script.google.com/macros/s/AKfycb.../exec"
              />
            </label>

            <label class="field">
              <span>Personal <code>SYNC_TOKEN</code> (from <code>bootstrapWorkspace()</code> Execution Log)</span>
              <div style="display:flex;gap:6px">
                <input
                  id="cfg-sync-token"
                  type="${showToken ? 'text' : 'password'}"
                  style="flex:1"
                  value="${esc(personalHub.syncToken || '')}"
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
              <span>Automatically push local edits to each item's owning Hub (debounced 2.5s; offline-safe in IndexedDB)</span>
            </label>

            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:4px">
              <span class="muted small">Stored locally in IndexedDB only — private tables never leave your Personal Hub.</span>
              <button type="submit" class="btn btn-primary btn-sm">Save Profile &amp; Hub</button>
            </div>
          </form>
        </section>

        <!-- Shared Hubs Manager (Option A Multi-User) -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">👥 Shared Hubs (${sharedHubs.length})</h2>
            <button id="btn-toggle-add-hub" class="btn btn-xs btn-secondary">
              ${showAddSharedHub ? 'Cancel' : '+ Connect Shared Hub'}
            </button>
          </div>

          ${
            showAddSharedHub
              ? `<form id="add-shared-hub-form" class="form-grid" style="margin-bottom:12px;padding:10px;border-radius:8px;background:var(--bg-input);border:1px solid var(--border)">
                  <label class="field">
                    <span>Shared Hub Name</span>
                    <input id="sh-label" type="text" required placeholder="e.g. Family Shared, Team Alpha" />
                  </label>
                  <label class="field">
                    <span>Shared Hub Web App URL (ends with <code>/exec</code>)</span>
                    <input id="sh-url" type="url" required placeholder="https://script.google.com/macros/s/AKfycb.../exec" />
                  </label>
                  <label class="field">
                    <span>Hub Token (Owner <code>SYNC_TOKEN</code> or Collaborator Token)</span>
                    <input id="sh-token" type="password" required placeholder="Paste token from Shared Hub owner" />
                  </label>
                  <div style="display:flex;justify-content:flex-end">
                    <button type="submit" class="btn btn-sm btn-primary">Connect &amp; Pull Shared Hub</button>
                  </div>
                </form>`
              : ''
          }

          <div class="row-list small">
            ${
              sharedHubs.length === 0
                ? `<div class="muted">
                    No Shared Hubs connected yet. Create a second Google Sheet inside a shared Drive folder, paste <code>Code.gs</code>, run <code>bootstrapWorkspace</code>, deploy as a Web App, and connect it here — then click <strong>📱 Invite QR</strong> to onboard collaborators in one scan!
                  </div>`
                : sharedHubs
                    .map((hub) => {
                      const projCount = state.projects.filter((p) => p.hubId === hub.id).length;
                      const isOwner = hub.remoteMeta?.isOwner !== false;
                      return `
                        <div class="row-item" style="flex-wrap:wrap">
                          <div>
                            <strong>👥 ${esc(hub.label)}</strong>
                            <span class="badge badge-purple" style="margin-left:6px">${projCount} proj</span>
                            ${hub.remoteMeta?.actorName ? `<span class="badge" style="margin-left:4px">as ${esc(hub.remoteMeta.actorName)}</span>` : ''}
                            <div class="muted" style="margin-top:2px">
                              ${hub.lastSyncedAt ? `Synced ${formatZonedTime(Date.parse(hub.lastSyncedAt), currentTz)}` : 'Not synced yet'}
                              ${hub.remoteMeta?.sheetName ? ` · ${esc(hub.remoteMeta.sheetName)}` : ''}
                            </div>
                          </div>
                          <div class="toolbar-group">
                            <button class="btn btn-xs btn-secondary" data-hub-ping="${hub.id}" ${busy ? 'disabled' : ''}>Ping</button>
                            <button class="btn btn-xs btn-secondary" data-hub-pull="${hub.id}" ${busy ? 'disabled' : ''}>↓ Pull</button>
                            <button class="btn btn-xs btn-secondary" data-hub-invite="${hub.id}" title="Generate a collaborator invite QR code for ONLY this Shared Hub" ${!isOwner ? 'disabled' : ''}>📱 Invite QR</button>
                            <button class="btn btn-xs btn-ghost" data-hub-remove="${hub.id}" title="Disconnect this Shared Hub">✕</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">⚡ Live Two-Way Sync Actions (All Connected Hubs)</h2>
            <span class="muted small">
              ${state.settings.lastSyncedAt ? `Last sync: ${formatZonedTime(Date.parse(state.settings.lastSyncedAt), currentTz)}` : 'Not synced yet'}
            </span>
          </div>

          <div class="toolbar-group" style="margin-bottom:12px">
            <button id="btn-gas-ping" class="btn btn-secondary" ${!personalConfigured || busy ? 'disabled' : ''}>
              1. Test Personal (Ping)
            </button>
            ${
              personalConfigured
                ? `<a
                    href="${esc(personalHub.webAppUrl.trim() + (personalHub.webAppUrl.includes('?') ? '&' : '?') + 'action=ping&token=' + encodeURIComponent(personalHub.syncToken.trim()))}"
                    target="_blank"
                    rel="noopener"
                    class="btn btn-ghost btn-sm"
                    title="Open Ping endpoint directly in a new tab to diagnose CORS / deployment permissions"
                  >Direct Ping ↗</a>`
                : ''
            }
            <button id="btn-gas-pull" class="btn btn-primary" ${!configured || busy ? 'disabled' : ''}>
              ↓ Pull All Hubs (Sheets + Docs + Cal)
            </button>
            <button id="btn-gas-push" class="btn btn-secondary" ${!configured || busy ? 'disabled' : ''}>
              ↑ Push All Hubs → Google Sheets
            </button>
            <button id="btn-gas-scrape" class="btn btn-secondary" ${!personalConfigured || busy ? 'disabled' : ''}>
              ⚡ Run Remote Doc Scraper &amp; Journal Router
            </button>
            <button id="btn-gas-tasks" class="btn btn-secondary" ${!personalConfigured || busy ? 'disabled' : ''} title="Two-way sync Low Groceries with Google Tasks ('ProjTodo Groceries')">
              ☑ Sync Google Tasks (Groceries)
            </button>
            <button id="btn-gas-qr" class="btn btn-secondary" ${!personalConfigured ? 'disabled' : ''} title="Generate a local QR code to pair your own Android phone">
              📱 My Phone QR
            </button>
          </div>

          ${
            meta
              ? `<div class="row-list small" style="margin-bottom:10px">
                  <div class="row-item">
                    <span>Personal Sheet: <strong>${esc(meta.sheetName)}</strong></span>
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
                ? `<div class="muted">Save your Personal Hub URL &amp; SYNC_TOKEN above, then click <strong>Test Personal (Ping)</strong>.</div>`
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

      <!-- RIGHT: Multi-User Setup Guide + Phase 4 + Telemetry -->
      <div class="bento-col">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">👥 How Federated Multi-User Works (Option A)</h2>
            <span class="badge badge-purple">True Drive Privacy</span>
          </div>
          <ol class="small" style="padding-left:18px;margin:0;display:flex;flex-direction:column;gap:7px;color:var(--text-muted)">
            <li><strong>Private stays private:</strong> Your Personal Hub holds your private projects, <code>Journal_Inbox</code>, Gmail GTD, Friends, and personal priority ordering (<code>User_Project_Prefs</code>).</li>
            <li><strong>Create a Shared Hub:</strong> Put a second Google Sheet (e.g., <code>Family_ProjTodo</code>) inside a Google Drive folder shared with your collaborators, paste <code>Code.gs</code>, run <code>bootstrapWorkspace</code>, and deploy as a Web App.</li>
            <li><strong>One-scan Collaborator Onboarding:</strong> Connect that Shared Hub on the left and click <strong>📱 Invite QR</strong>. It mints a dedicated collaborator token (revocable anytime!) and shows a <code>#join=</code> QR code that attaches <em>only</em> the Shared Hub to their app.</li>
            <li><strong>Independent Focus, Shared Momentum:</strong> Dragging a shared project saves your order privately in your Personal Hub, while Doc edits &amp; completions stay shared with attribution (<code>updatedBy</code>) and <code>LockService</code> concurrency protection.</li>
          </ol>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">☑ Google Tasks &amp; Multi-Inbox Gmail Setup</h2>
            <span class="badge badge-success">Personal @gmail.com Ready</span>
          </div>
          <div class="row-list small">
            <div class="row-item">
              <div>
                <strong>Bidirectional Groceries &amp; Project Checklists (Google Tasks API)</strong>
                <div class="muted">In Apps Script left sidebar click <strong>Services (+) → Google Tasks API → Add</strong>, run <code>bootstrapWorkspace</code> once to migrate columns, then <strong>Deploy → Manage deployments → Edit → New version</strong>.</div>
              </div>
            </div>
            <div class="row-item">
              <div>
                <strong>Multi-Inbox GTD Emails &amp; Friend Contact Auto-Detection</strong>
                <div class="muted">Deploy <code>apps-script/GmailCollector.gs</code> in each Gmail account (Personal, Work) with Editor access to your Personal <code>ProjTodo_Master</code> and run <code>installCollectorTrigger()</code>.</div>
              </div>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📊 Local IndexedDB Telemetry &amp; Build</h2>
            <div class="toolbar-group">
              <button id="btn-sync-categories" class="btn btn-xs btn-secondary" title="Add, rename, recolor, or delete categories">🎨 Categories (${(state.categories || []).length})</button>
              <button id="btn-force-refresh" class="btn btn-xs btn-secondary" title="Clear Service Worker cache and reload latest version">🔄 Force Update</button>
            </div>
          </div>
          <div class="row-list small">
            <div class="row-item"><span>App Version / SW Cache</span><strong><code>${APP_VERSION}</code> · <code>${SW_CACHE_VERSION}</code></strong></div>
            <div class="row-item"><span>Connected Hubs (Personal + Shared)</span><strong>1 + ${sharedHubs.length}</strong></div>
            <div class="row-item"><span>Projects (Personal / Shared)</span><strong>${state.projects.filter((p) => !p.hubId || p.hubId === 'personal').length} / ${state.projects.filter((p) => p.hubId && p.hubId !== 'personal').length}</strong></div>
            <div class="row-item"><span>Actionable Steps</span><strong>${state.tasks.length}</strong></div>
            <div class="row-item"><span>Pantry Staples / Periodic Tasks</span><strong>${state.pantryItems.length} / ${state.periodicTasks.length}</strong></div>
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
    if (confirm('Reset local IndexedDB back to the 2026-06-12 demo dataset? (Your Hub URLs & tokens will be kept.)')) {
      ctx.resetDemoState();
    }
  });

  container.querySelector('#btn-sync-categories')?.addEventListener('click', () => ctx.openCategoriesManager());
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
    const newUrl = container.querySelector('#cfg-webapp-url').value.trim();
    const newTok = container.querySelector('#cfg-sync-token').value.trim();
    const newName = container.querySelector('#cfg-display-name').value.trim() || 'Me';
    const newCollabs = container
      .querySelector('#cfg-collaborators')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    personalHub.webAppUrl = newUrl;
    personalHub.syncToken = newTok;
    state.settings.webAppUrl = newUrl;
    state.settings.syncToken = newTok;
    state.settings.userProfile = { displayName: newName, collaborators: newCollabs };
    state.settings.timeZone = container.querySelector('#cfg-timezone').value || DEFAULT_TIME_ZONE;
    state.settings.autoPush = container.querySelector('#cfg-auto-push').checked;
    ctx.persistAndRender(`Saved Profile (${newName}) & Personal Hub`, { skipAutoPush: true });
  });

  // Shared Hub CRUD
  container.querySelector('#btn-toggle-add-hub')?.addEventListener('click', () => {
    showAddSharedHub = !showAddSharedHub;
    renderSyncView(container, ctx);
    if (showAddSharedHub) {
      requestAnimationFrame(() => container.querySelector('#sh-label')?.focus());
    }
  });

  container.querySelector('#add-shared-hub-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const label = container.querySelector('#sh-label').value.trim();
    const webAppUrl = container.querySelector('#sh-url').value.trim();
    const syncToken = container.querySelector('#sh-token').value.trim();
    if (!label || !webAppUrl || !syncToken) return;
    showAddSharedHub = false;
    await ctx.addSharedHub({ label, webAppUrl, syncToken });
  });

  container.querySelectorAll('[data-hub-ping]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.testHubConnection(btn.dataset.hubPing))
  );
  container.querySelectorAll('[data-hub-pull]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.pullSingleHub(btn.dataset.hubPull))
  );
  container.querySelectorAll('[data-hub-invite]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.openSharedHubInviteQr(btn.dataset.hubInvite))
  );
  container.querySelectorAll('[data-hub-remove]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.removeSharedHub(btn.dataset.hubRemove))
  );

  container.querySelector('#btn-gas-ping')?.addEventListener('click', () => ctx.testGoogleConnection());
  container.querySelector('#btn-gas-pull')?.addEventListener('click', () => ctx.pullGoogleData());
  container.querySelector('#btn-gas-push')?.addEventListener('click', () => ctx.pushGoogleData({ pushJournal: true }));
  container.querySelector('#btn-gas-scrape')?.addEventListener('click', () => ctx.runGoogleScraper());
  container.querySelector('#btn-gas-tasks')?.addEventListener('click', () => ctx.syncGoogleTasks());
  container.querySelector('#btn-gas-qr')?.addEventListener('click', () => ctx.openPhonePairingQr());
}
