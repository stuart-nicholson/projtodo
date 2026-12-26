// 4-Tab Project Doc Workbench Modal (Summary | Milestones | Log | Research + Metrics)

import { getAllHubs, getHubBadgeLabel, isSharedItem, PERSONAL_HUB_ID } from '../hubs.js';
import { computeProjectMetrics, computeTextDiffMagnitude, getCategoryColor, getCategoryMap } from '../scoring.js';
import { DEFAULT_TIME_ZONE, esc, formatDuration, formatShortDate, formatYmdDot } from '../ui.js';

let activeTab = 'Summary';

export function renderProjectWorkbench(container, projectId, ctx) {
  const { state, refNowMs } = ctx;
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const project = state.projects.find((p) => p.id === projectId);
  if (!project) return;

  const metrics = computeProjectMetrics(project, state, refNowMs, state.settings.scorePreset);
  const tasks = state.tasks.filter((t) => t.projectId === project.id);
  const history = state.changeLog
    .filter((c) => c.projectId === project.id && !c.revertedAt)
    .slice()
    .reverse();

  const tabNames = ['Summary', 'Milestones', 'Log', 'Research', 'Metrics & Links'];
  if (!tabNames.includes(activeTab)) activeTab = 'Summary';

  const isDocTab = ['Summary', 'Milestones', 'Log', 'Research'].includes(activeTab);
  const tabContent = isDocTab ? project.tabs?.[activeTab] || '' : '';
  const catNames = Object.keys(getCategoryMap(state));
  const catColor = getCategoryColor(project.category, state);
  const shared = isSharedItem(project);
  const hubLabel = getHubBadgeLabel(state, project.hubId);
  const allHubs = getAllHubs(state);

  container.innerHTML = `
    <div class="modal-header">
      <div style="min-width:0">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <select id="wb-category" class="select" style="padding:3px 8px;font-size:12px;font-weight:700;background:${catColor};color:#fff;border:none;border-radius:999px" aria-label="Project Category" title="Change project category">
            ${catNames
              .map(
                (c) =>
                  `<option value="${esc(c)}" style="background:#17202d;color:#edf2f7" ${c === project.category ? 'selected' : ''}>${esc(c)}</option>`
              )
              .join('')}
          </select>
          <span class="badge ${shared ? 'badge-purple' : ''}">${shared ? `👥 ${esc(hubLabel)}` : '🔒 Personal'}</span>
          <h2 id="dlg-project-title" style="margin:0">${esc(project.title)}</h2>
          <span class="muted small"><code>#${esc(project.primaryTag)}</code> · ${esc(project.id)}</span>
        </div>
        <div class="toolbar-group" style="margin-top:6px">
          <span class="badge badge-accent">Score ${Math.round(metrics.score * 100)}</span>
          <span class="badge">wAge ${metrics.weightedAgeDays}d</span>
          <span class="badge">${metrics.percentComplete}% done</span>
          <span class="badge">${metrics.docChars} chars</span>
          ${project.updatedBy ? `<span class="badge">Edited by ${esc(project.updatedBy)}</span>` : ''}
          <a href="${esc(project.docUrl || '#')}" target="_blank" rel="noopener" class="btn btn-xs btn-secondary">Open in Google Docs ↗</a>
        </div>
      </div>
      <button type="button" class="btn btn-ghost icon-btn" data-close-dialog="dlg-project" aria-label="Close">✕</button>
    </div>

    <div class="modal-body">
      <div class="doc-tabs" role="tablist">
        ${tabNames
          .map(
            (name) =>
              `<button type="button" role="tab" class="doc-tab ${activeTab === name ? 'active' : ''}" data-wb-tab="${name}">${name}</button>`
          )
          .join('')}
      </div>

      ${
        isDocTab
          ? `
            ${
              shared && activeTab === 'Log'
                ? `<form id="wb-append-log-form" style="display:flex;gap:6px;margin-bottom:10px">
                    <input type="text" id="wb-append-log-input" class="input" style="flex:1" placeholder="Concurrency-safe append to shared Log (won't clobber collaborator edits)..." />
                    <button type="submit" class="btn btn-sm btn-primary">+ Append Log</button>
                  </form>`
                : shared
                ? `<div class="row-item ramp-calm small" style="margin-bottom:8px">
                    <span>👥 <strong>Shared Doc:</strong> For simultaneous multi-person editing, use <strong>Open in Google Docs ↗</strong> (Google Docs handles real-time multiplayer merging).</span>
                  </div>`
                : ''
            }
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">
              <span class="muted small">Editing native Google Doc tab <strong>${activeTab}</strong> — saving computes Snapshot Diff &amp; cross-routes any <code>&gt;&gt; #tag: note</code> lines.</span>
              <span id="wb-live-diff" class="badge">No unsaved changes</span>
            </div>
            <textarea id="wb-editor" class="doc-editor">${esc(tabContent)}</textarea>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">
              <button type="button" id="wb-save-tab" class="btn btn-primary btn-sm">Save Tab &amp; Compute Snapshot Diff</button>
            </div>

            ${
              activeTab === 'Milestones'
                ? `
                  <hr style="border:none;border-top:1px solid var(--border);margin:16px 0" />
                  <div class="card-header" style="margin-bottom:8px">
                    <h3 class="card-title">Actionable Steps (Synced with Milestones Tab)</h3>
                    <button type="button" id="wb-sync-tasks" class="btn btn-xs btn-secondary" title="Export &amp; sync this project's checklist bidirectionally with Google Tasks">
                      ☑ Sync to Google Tasks
                    </button>
                  </div>
                  <div class="row-list" style="margin-bottom:10px">
                    ${tasks
                      .map(
                        (t) => `
                          <div class="step-row ${t.status === 'done' ? 'done' : ''}">
                            <div class="row-main">
                              <input type="checkbox" ${t.status === 'done' ? 'checked' : ''} data-wb-task="${t.id}" />
                              <span>${esc(t.title)}</span>
                            </div>
                            <div class="toolbar-group">
                              <button type="button" class="btn btn-xs btn-ghost" data-wb-task-dri="${t.id}" title="Click to assign collaborator / DRI">
                                👤 ${esc(t.assignee || 'Unassigned')}
                              </button>
                              <span class="badge">${t.activeMin || 15}m</span>
                              ${
                                t.executionMode === 'async_trigger'
                                  ? `<button type="button" class="btn btn-xs btn-primary" data-wb-timer="${t.id}">▶ Async (${formatDuration(t.passiveMin)})</button>`
                                  : t.executionMode === 'parallel_human'
                                  ? `<span class="badge badge-cyan">Parallel</span>`
                                  : ''
                              }
                            </div>
                          </div>
                        `
                      )
                      .join('')}
                  </div>
                  <form id="wb-add-step-form" style="display:flex;flex-wrap:wrap;gap:6px">
                    <input type="text" id="wb-step-title" class="input" style="flex:2;min-width:200px" placeholder="Add step..." required />
                    <input type="number" id="wb-step-min" class="input" style="width:76px" value="15" min="1" title="Active minutes" />
                    <select id="wb-step-mode" class="select">
                      <option value="focused">Focused</option>
                      <option value="parallel_human">Parallel OK</option>
                      <option value="async_trigger">Async Kick-off (e.g. 3D Print)</option>
                    </select>
                    <input type="number" id="wb-step-passive" class="input" style="width:86px" value="120" min="0" title="Passive unattended minutes (for Async)" />
                    <button type="submit" class="btn btn-sm btn-secondary">+ Add Step</button>
                  </form>
                `
                : ''
            }
          `
          : `
            <div class="field-row" style="margin-bottom:14px">
              <div class="card">
                <h3 class="card-title" style="margin-bottom:8px">Bubble-Up Signal Breakdown</h3>
                <div class="row-list small">
                  <div class="row-item"><span>Due Date Urgency</span><strong>${Math.round(metrics.urgency * 100)}% (${formatShortDate(metrics.earliestDueIso, refNowMs, tz)})</strong></div>
                  <div class="row-item"><span>Manual Priority + Boost</span><strong>${Math.round(metrics.manual * 100)}%</strong></div>
                  <div class="row-item"><span>Attention (Opens &amp; Dwell)</span><strong>${Math.round(metrics.attention * 100)}%</strong></div>
                  <div class="row-item"><span>Size-Weighted Recency</span><strong>${Math.round(metrics.recency * 100)}% (wAge ${metrics.weightedAgeDays}d)</strong></div>
                  <div class="row-item"><span>Touches (30d / 1y)</span><strong>${metrics.touches30d} / ${metrics.touches365d}</strong></div>
                  <div class="row-item">
                    <span>Workspace Hub</span>
                    <select id="wb-hub-select" class="select" style="padding:3px 8px;font-size:12px">
                      ${allHubs
                        .map(
                          (h) =>
                            `<option value="${esc(h.id)}" ${(project.hubId || PERSONAL_HUB_ID) === h.id ? 'selected' : ''}>${h.id === PERSONAL_HUB_ID ? '🔒 ' : '👥 '}${esc(h.label)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>
                </div>
              </div>

              <div class="card">
                <h3 class="card-title" style="margin-bottom:8px">Linked Google Workspace COTS Artifacts</h3>
                <div class="row-list small" style="margin-bottom:10px">
                  ${(project.links || [])
                    .map(
                      (lk, idx) => `
                        <div class="row-item">
                          <span><span class="badge badge-accent">${esc(lk.type)}</span> ${esc(lk.label)}</span>
                          <div class="toolbar-group">
                            <a href="${esc(lk.url)}" target="_blank" rel="noopener" class="btn btn-xs btn-ghost">Open ↗</a>
                            <button type="button" class="btn btn-xs btn-ghost" data-wb-del-link="${idx}" title="Remove link">✕</button>
                          </div>
                        </div>
                      `
                    )
                    .join('')}
                </div>
                <form id="wb-add-link-form" style="display:flex;flex-wrap:wrap;gap:6px">
                  <select id="wb-link-type" class="select">
                    <option value="gdoc">gDoc</option>
                    <option value="gsheet">gSheet</option>
                    <option value="gslide">gSlide</option>
                    <option value="gmail">Gmail</option>
                    <option value="web">Web</option>
                  </select>
                  <input type="text" id="wb-link-label" class="input" style="flex:1;min-width:120px" placeholder="Label..." required />
                  <input type="url" id="wb-link-url" class="input" style="flex:2;min-width:160px" placeholder="https://docs.google.com/..." required />
                  <button type="submit" class="btn btn-xs btn-secondary">+ Link</button>
                </form>
              </div>
            </div>

            <div class="card">
              <h3 class="card-title" style="margin-bottom:8px">Size-Weighted Change History (${history.length} events)</h3>
              <div class="row-list small">
                ${
                  history.length === 0
                    ? `<div class="muted">No recorded edits yet.</div>`
                    : history
                        .slice(0, 10)
                        .map(
                          (h) => `
                            <div class="row-item">
                              <span>${esc(h.summary)}${h.actor ? ` <span class="muted">(${esc(h.actor)})</span>` : ''}</span>
                              <span class="badge">w=${h.changeWeight} · ${formatYmdDot(h.timestamp, tz, refNowMs)}</span>
                            </div>
                          `
                        )
                        .join('')
                }
              </div>
            </div>
          `
      }
    </div>
  `;

  container.querySelectorAll('[data-close-dialog]').forEach((btn) =>
    btn.addEventListener('click', () => document.getElementById(btn.dataset.closeDialog)?.close())
  );

  container.querySelector('#wb-category')?.addEventListener('change', (e) => {
    ctx.changeProjectCategory(projectId, e.target.value);
    renderProjectWorkbench(container, projectId, ctx);
  });

  container.querySelectorAll('[data-wb-tab]').forEach((btn) =>
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.wbTab;
      renderProjectWorkbench(container, projectId, ctx);
    })
  );

  const editor = container.querySelector('#wb-editor');
  const diffBadge = container.querySelector('#wb-live-diff');
  if (editor && diffBadge) {
    editor.addEventListener('input', () => {
      const diff = computeTextDiffMagnitude(tabContent, editor.value);
      diffBadge.textContent =
        diff.deltaAbs === 0
          ? 'No unsaved changes'
          : `Δ ${diff.deltaAbs} chars · Weight +${diff.weight}`;
      diffBadge.className = diff.deltaAbs > 0 ? 'badge badge-success' : 'badge';
    });

    container.querySelector('#wb-save-tab')?.addEventListener('click', () => {
      ctx.saveProjectTab(projectId, activeTab, editor.value);
      renderProjectWorkbench(container, projectId, ctx);
    });
  }

  container.querySelector('#wb-append-log-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#wb-append-log-input');
    const txt = inp?.value.trim();
    if (!txt) return;
    ctx.appendSharedProjectLog(projectId, txt);
    renderProjectWorkbench(container, projectId, ctx);
  });

  container.querySelectorAll('[data-wb-task-dri]').forEach((btn) =>
    btn.addEventListener('click', () => {
      ctx.cycleTaskAssignee(btn.dataset.wbTaskDri);
      renderProjectWorkbench(container, projectId, ctx);
    })
  );

  container.querySelector('#wb-hub-select')?.addEventListener('change', (e) => {
    ctx.moveProjectToHub(projectId, e.target.value);
    renderProjectWorkbench(container, projectId, ctx);
  });

  container.querySelectorAll('[data-wb-task]').forEach((cb) =>
    cb.addEventListener('change', () => {
      ctx.toggleTaskDone(cb.dataset.wbTask);
      renderProjectWorkbench(container, projectId, ctx);
    })
  );

  container.querySelectorAll('[data-wb-timer]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.startAsyncTimer(btn.dataset.wbTimer))
  );

  container.querySelector('#wb-add-step-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = container.querySelector('#wb-step-title').value.trim();
    if (!title) return;
    const activeMin = Number(container.querySelector('#wb-step-min').value) || 15;
    const executionMode = container.querySelector('#wb-step-mode').value;
    const passiveMin = executionMode === 'async_trigger' ? Number(container.querySelector('#wb-step-passive').value) || 60 : 0;
    ctx.addProjectStep(projectId, { title, activeMin, executionMode, passiveMin });
    renderProjectWorkbench(container, projectId, ctx);
  });

  container.querySelector('#wb-sync-tasks')?.addEventListener('click', () => {
    ctx.syncProjectToGoogleTasks(projectId);
  });

  container.querySelector('#wb-add-link-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const type = container.querySelector('#wb-link-type').value;
    const label = container.querySelector('#wb-link-label').value.trim();
    const url = container.querySelector('#wb-link-url').value.trim();
    if (!label || !url) return;
    ctx.addProjectLink(projectId, { type, label, url });
    renderProjectWorkbench(container, projectId, ctx);
  });

  container.querySelectorAll('[data-wb-del-link]').forEach((btn) =>
    btn.addEventListener('click', () => {
      ctx.removeProjectLink(projectId, Number(btn.dataset.wbDelLink));
      renderProjectWorkbench(container, projectId, ctx);
    })
  );
}
