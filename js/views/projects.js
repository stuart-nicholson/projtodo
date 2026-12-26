// Projects List with 4-Level Semantic Zoom, Bubble-Up Presets, Drag-and-Drop & Alt+Shift Keyboard Reorder

import { getAllHubs, getEffectiveProjectPrefs, getHubBadgeLabel, isSharedItem, PERSONAL_HUB_ID } from '../hubs.js';
import { computeProjectMetrics, getCategoryColor, WEIGHT_PRESETS } from '../scoring.js';
import { DEFAULT_TIME_ZONE, esc, formatDuration, formatShortDate } from '../ui.js';

let draggedProjectId = null;
let scopeFilter = 'all';

export function getOrderedProjects(state, refNowMs) {
  const preset = state.settings.scorePreset || 'balanced';
  const enriched = state.projects.map((project) => ({
    project,
    metrics: computeProjectMetrics(project, state, refNowMs, preset),
    prefs: getEffectiveProjectPrefs(project, state)
  }));

  if (preset === 'manual') {
    enriched.sort((a, b) => (a.prefs.lexorank ?? 0) - (b.prefs.lexorank ?? 0));
  } else {
    enriched.sort((a, b) => b.metrics.score - a.metrics.score);
  }
  return enriched;
}

export function renderProjectsView(container, ctx) {
  const { state, refNowMs, selectedProjectId } = ctx;
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;
  const zoom = state.settings.zoomLevel ?? 1;
  const preset = state.settings.scorePreset || 'balanced';
  const allHubs = getAllHubs(state);
  const ordered = getOrderedProjects(state, refNowMs).filter(({ project }) => {
    const pHub = project.hubId || PERSONAL_HUB_ID;
    if (scopeFilter === 'personal') return pHub === PERSONAL_HUB_ID;
    if (scopeFilter === 'shared') return pHub !== PERSONAL_HUB_ID;
    if (scopeFilter !== 'all') return pHub === scopeFilter;
    return true;
  });

  const zoomLabels = ['0 · Horizon', '1 · Outline', '2 · Deep Steps', '3 · Focus'];

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <span class="small muted">Bubble-Up Mode:</span>
        <div class="chip-group">
          ${Object.entries(WEIGHT_PRESETS)
            .map(
              ([k, v]) =>
                `<button class="chip ${preset === k ? 'active' : ''}" data-preset="${k}">${esc(v.label)}</button>`
            )
            .join('')}
        </div>
      </div>

      <div class="toolbar-group">
        <select id="proj-filter-scope" class="select" aria-label="Filter projects by scope">
          <option value="all" ${scopeFilter === 'all' ? 'selected' : ''}>Scope: All</option>
          <option value="personal" ${scopeFilter === 'personal' ? 'selected' : ''}>🔒 Personal</option>
          <option value="shared" ${scopeFilter === 'shared' ? 'selected' : ''}>👥 Shared</option>
          ${allHubs
            .filter((h) => h.id !== PERSONAL_HUB_ID)
            .map((h) => `<option value="${esc(h.id)}" ${scopeFilter === h.id ? 'selected' : ''}>👥 ${esc(h.label)}</option>`)
            .join('')}
        </select>
        <span class="small muted">Semantic Zoom (<kbd>[</kbd>/<kbd>]</kbd>):</span>
        <div class="chip-group">
          ${zoomLabels
            .map(
              (lbl, idx) =>
                `<button class="chip ${zoom === idx ? 'active' : ''}" data-zoom="${idx}">${lbl}</button>`
            )
            .join('')}
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:12px;padding:9px 14px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between">
      <div class="small muted">
        <strong>Keyboard &amp; DnD:</strong>
        Click a row to select · <kbd>Alt+Shift+↑</kbd> / <kbd>↓</kbd> to move priority · Drag <code>⋮⋮</code> to reorder · <kbd>[</kbd> / <kbd>]</kbd> to zoom
      </div>
      <div class="small muted" style="display:flex;gap:10px;align-items:center">
        <span><span class="legend-dot" style="background:#ef4444"></span> Due</span>
        <span><span class="legend-dot" style="background:#a855f7"></span> Manual</span>
        <span><span class="legend-dot" style="background:#06b6d4"></span> Attention</span>
        <span><span class="legend-dot" style="background:#10b981"></span> Weighted Recency</span>
      </div>
    </div>

    <div class="project-list" id="project-dnd-list">
      ${ordered
        .map(({ project, metrics }, idx) => {
          const isSelected = project.id === selectedProjectId;
          const tasks = state.tasks
            .filter((t) => t.projectId === project.id)
            .sort((a, b) => (a.status === 'done') - (b.status === 'done') || (a.lexorank ?? 0) - (b.lexorank ?? 0));
          const incomplete = tasks.filter((t) => t.status !== 'done');
          const visibleTasks =
            zoom === 0 ? [] : zoom === 1 ? incomplete.slice(0, 2) : zoom === 2 ? tasks : incomplete.slice(0, 1);

          const w = WEIGHT_PRESETS[preset] || WEIGHT_PRESETS.balanced;
          const uPct = Math.round(w.u * metrics.urgency * 100);
          const mPct = Math.round(w.m * metrics.manual * 100);
          const aPct = Math.round(w.a * metrics.attention * 100);
          const rPct = Math.round(w.r * metrics.recency * 100);

          // In Focus zoom (3), emphasize only the top or selected project
          if (zoom === 3 && ((selectedProjectId && !isSelected) || (!selectedProjectId && idx > 0))) {
            return '';
          }

          return `
            <article
              class="project-card ${isSelected ? 'selected' : ''}"
              draggable="true"
              data-project-card="${project.id}"
            >
              <div class="project-card-head">
                <div class="row-main" style="flex:1">
                  <span class="drag-handle" title="Drag to reorder">⋮⋮</span>
                  <span class="badge" style="background:${getCategoryColor(project.category, state)};color:#fff;border:none">${esc(project.category)}</span>
                  ${isSharedItem(project) ? `<span class="badge badge-purple" title="Shared Hub project — your drag order is saved privately in your Personal Hub">👥 ${esc(getHubBadgeLabel(state, project.hubId))}</span>` : ''}
                  <strong style="font-size:${zoom === 3 ? '18px' : '15px'};cursor:pointer" data-open-project="${project.id}">${esc(project.title)}</strong>
                  <span class="muted small">#${esc(project.primaryTag)}</span>
                </div>

                <div class="toolbar-group">
                  <span class="badge" title="Size-weighted average age of changes (not just last touch!)">
                    wAge ${metrics.weightedAgeDays}d
                  </span>
                  <span class="badge">${metrics.percentComplete}% (${metrics.doneItems}/${metrics.totalItems})</span>
                  ${
                    metrics.earliestDueIso
                      ? `<span class="badge ${metrics.daysUntilDue <= 5 ? 'badge-danger' : 'badge-warn'}">${formatShortDate(metrics.earliestDueIso, refNowMs, tz)}</span>`
                      : ''
                  }
                  <div
                    class="score-bar"
                    title="Bubble Score ${Math.round(metrics.score * 100)} — Due ${Math.round(metrics.urgency * 100)}% | Manual ${Math.round(metrics.manual * 100)}% | Attention ${Math.round(metrics.attention * 100)}% | Size-Weighted Recency ${Math.round(metrics.recency * 100)}%"
                  >
                    <span class="score-seg-u" style="width:${uPct}%"></span>
                    <span class="score-seg-m" style="width:${mPct}%"></span>
                    <span class="score-seg-a" style="width:${aPct}%"></span>
                    <span class="score-seg-r" style="width:${rPct}%"></span>
                  </div>
                  <button class="btn btn-xs btn-ghost" data-move-project="${project.id}:up" title="Move Up (Alt+Shift+↑)">↑</button>
                  <button class="btn btn-xs btn-ghost" data-move-project="${project.id}:down" title="Move Down (Alt+Shift+↓)">↓</button>
                  <button class="btn btn-xs btn-secondary" data-open-project="${project.id}">4-Tab Doc →</button>
                </div>
              </div>

              ${
                zoom >= 2
                  ? `<div class="muted small" style="margin-top:6px">
                      ${esc((project.tabs?.Summary || '').split('\n').filter((l) => l.trim() && !/^(Category|Tags|Status|Due):/i.test(l)).join(' ').slice(0, 220))}
                    </div>`
                  : ''
              }

              ${
                visibleTasks.length > 0
                  ? `<div class="step-list">
                      ${visibleTasks
                        .map((t) => {
                          const isRunning = state.activeTimers.some((tm) => tm.taskId === t.id);
                          return `
                            <div class="step-row ${t.status === 'done' ? 'done' : ''}">
                              <div class="row-main">
                                <input type="checkbox" ${t.status === 'done' ? 'checked' : ''} data-toggle-task="${t.id}" />
                                <span>${esc(t.title)}</span>
                              </div>
                              <div class="toolbar-group">
                                <span class="badge">${t.activeMin || 15}m</span>
                                ${
                                  t.executionMode === 'async_trigger'
                                    ? `<button class="btn btn-xs ${isRunning ? 'btn-secondary' : 'btn-primary'}" data-start-timer="${t.id}">
                                        ${isRunning ? '⏱ Running' : `⚡ Async (${formatDuration(t.passiveMin)})`}
                                      </button>`
                                    : t.executionMode === 'parallel_human'
                                    ? `<span class="badge badge-cyan">Parallel OK</span>`
                                    : ''
                                }
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
                  : ''
              }
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  // Wire controls
  container.querySelector('#proj-filter-scope')?.addEventListener('change', (e) => {
    scopeFilter = e.target.value;
    renderProjectsView(container, ctx);
  });

  container.querySelectorAll('[data-preset]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.setScorePreset(btn.dataset.preset))
  );

  container.querySelectorAll('[data-zoom]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.setZoomLevel(Number(btn.dataset.zoom)))
  );

  container.querySelectorAll('[data-open-project]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.openProject(btn.dataset.openProject);
    })
  );

  container.querySelectorAll('[data-move-project]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const [id, dir] = btn.dataset.moveProject.split(':');
      ctx.moveProjectByDirection(id, dir === 'up' ? -1 : 1);
    })
  );

  container.querySelectorAll('[data-toggle-task]').forEach((cb) =>
    cb.addEventListener('change', () => ctx.toggleTaskDone(cb.dataset.toggleTask))
  );

  container.querySelectorAll('[data-start-timer]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.startAsyncTimer(btn.dataset.startTimer);
    })
  );

  // Selection + HTML5 Drag-and-Drop
  container.querySelectorAll('[data-project-card]').forEach((card) => {
    const id = card.dataset.projectCard;
    card.addEventListener('click', () => ctx.selectProject(id));

    card.addEventListener('dragstart', (e) => {
      draggedProjectId = id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    });

    card.addEventListener('dragend', () => {
      draggedProjectId = null;
      card.classList.remove('dragging');
      container.querySelectorAll('.drag-over').forEach((el) => el.classList.remove('drag-over'));
    });

    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (draggedProjectId && draggedProjectId !== id) {
        card.classList.add('drag-over');
      }
    });

    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));

    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      const sourceId = draggedProjectId || e.dataTransfer.getData('text/plain');
      if (sourceId && sourceId !== id) {
        ctx.reorderProjectBefore(sourceId, id);
      }
    });
  });
}
