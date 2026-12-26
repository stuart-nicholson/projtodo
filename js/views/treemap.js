// Interactive Portfolio Treemap & Waffle Chart Explorer

import { getAllHubs, getHubBadgeLabel, isSharedItem, PERSONAL_HUB_ID } from '../hubs.js';
import { computeProjectMetrics, getCategoryColor, getCategoryMap, heatColor, tagColor } from '../scoring.js';
import { DEFAULT_TIME_ZONE, esc, formatShortDate } from '../ui.js';

let layoutMode = 'treemap'; // 'treemap' | 'waffle'
let colorBy = 'category'; // category | tag | due | percent | priority | touches30d | touches365d | recency
let sizeBy = 'score'; // score | equal | staleness | docChars | effort
let filterCategory = 'All';
let filterTag = 'All';
let filterWindow = 'all'; // all | due14 | dormant30 | active
let filterScope = 'all'; // all | personal | shared | <hubId>

/**
 * Clean binary-split squarified treemap layout (returns x, y, w, h in percentages 0..100).
 */
function layoutTreemap(items, x = 0, y = 0, w = 100, h = 100) {
  if (items.length === 0) return [];
  if (items.length === 1) {
    return [{ ...items[0], x, y, w, h }];
  }

  const total = items.reduce((s, it) => s + it.weight, 0) || 1;
  // Find balanced split index near 50% of total weight
  let acc = 0;
  let splitIdx = 1;
  for (let i = 0; i < items.length - 1; i++) {
    acc += items[i].weight;
    splitIdx = i + 1;
    if (acc >= total * 0.45) break;
  }

  const first = items.slice(0, splitIdx);
  const rest = items.slice(splitIdx);
  const firstSum = first.reduce((s, it) => s + it.weight, 0);
  const ratio = firstSum / total;

  if (w >= h) {
    const w1 = w * ratio;
    return [
      ...layoutTreemap(first, x, y, w1, h),
      ...layoutTreemap(rest, x + w1, y, w - w1, h)
    ];
  } else {
    const h1 = h * ratio;
    return [
      ...layoutTreemap(first, x, y, w, h1),
      ...layoutTreemap(rest, x, y + h1, w, h - h1)
    ];
  }
}

function getTileColor(project, metrics, state) {
  switch (colorBy) {
    case 'category':
      return getCategoryColor(project.category, state);
    case 'tag':
      return tagColor(project.primaryTag || project.tags?.[0] || project.id);
    case 'due':
      return heatColor(metrics.urgency, 'urgency');
    case 'percent':
      return heatColor(metrics.percentComplete / 100, 'progress');
    case 'priority':
      return heatColor(metrics.manual, 'urgency');
    case 'touches30d':
      return heatColor(Math.min(1, metrics.touches30d / 5), 'warm');
    case 'touches365d':
      return heatColor(Math.min(1, metrics.touches365d / 12), 'warm');
    case 'recency':
      return heatColor(metrics.recency, 'progress');
    default:
      return '#2563eb';
  }
}

function getTileWeight(metrics) {
  switch (sizeBy) {
    case 'equal':
      return 1;
    case 'staleness':
      return Math.max(10, Math.min(200, metrics.daysSinceTouch + 10));
    case 'docChars':
      return Math.max(200, metrics.docChars);
    case 'effort':
      return Math.max(15, metrics.remainingActiveMin);
    case 'score':
    default:
      return Math.max(0.22, metrics.score);
  }
}

export function renderTreemapView(container, ctx) {
  const { state, refNowMs } = ctx;
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;

  const catMap = getCategoryMap(state);
  const categories = ['All', ...Object.keys(catMap)];
  const allTags = ['All', ...new Set(state.projects.flatMap((p) => p.tags || [p.primaryTag]).filter(Boolean))];
  const allHubs = getAllHubs(state);

  const enriched = state.projects
    .map((project) => ({
      project,
      metrics: computeProjectMetrics(project, state, refNowMs, state.settings.scorePreset)
    }))
    .filter(({ project, metrics }) => {
      const pHub = project.hubId || PERSONAL_HUB_ID;
      if (filterScope === 'personal' && pHub !== PERSONAL_HUB_ID) return false;
      if (filterScope === 'shared' && pHub === PERSONAL_HUB_ID) return false;
      if (filterScope !== 'all' && filterScope !== 'personal' && filterScope !== 'shared' && pHub !== filterScope) return false;
      if (filterCategory !== 'All' && project.category !== filterCategory) return false;
      if (
        filterTag !== 'All' &&
        project.primaryTag !== filterTag &&
        !(project.tags || []).includes(filterTag)
      ) {
        return false;
      }
      if (filterWindow === 'due14' && (metrics.daysUntilDue === null || metrics.daysUntilDue > 14)) return false;
      if (filterWindow === 'dormant30' && metrics.daysSinceTouch < 30) return false;
      if (filterWindow === 'active' && project.status !== 'active') return false;
      return true;
    })
    .map((item) => ({
      ...item,
      weight: getTileWeight(item.metrics),
      color: getTileColor(item.project, item.metrics, state)
    }))
    .sort((a, b) => b.weight - a.weight);

  const rects = layoutMode === 'treemap' ? layoutTreemap(enriched) : enriched;

  const metricPill = (m) => {
    if (colorBy === 'percent') return `${m.percentComplete}% complete`;
    if (colorBy === 'due') return formatShortDate(m.earliestDueIso, refNowMs, tz);
    if (colorBy === 'touches30d') return `${m.touches30d} edits (30d)`;
    if (colorBy === 'touches365d') return `${m.touches365d} edits (1y)`;
    if (colorBy === 'recency') return `wAge ${m.weightedAgeDays}d`;
    if (colorBy === 'priority') return `Priority ${Math.round(m.manual * 100)}%`;
    return `${m.percentComplete}% · wAge ${m.weightedAgeDays}d`;
  };

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="chip-group">
          <button class="chip ${layoutMode === 'treemap' ? 'active' : ''}" data-layout="treemap">▦ Treemap</button>
          <button class="chip ${layoutMode === 'waffle' ? 'active' : ''}" data-layout="waffle">⊞ Waffle Grid</button>
        </div>

        <label class="small muted">Color:
          <select id="tm-color" class="select">
            <option value="category" ${colorBy === 'category' ? 'selected' : ''}>Category / Domain</option>
            <option value="tag" ${colorBy === 'tag' ? 'selected' : ''}>Primary Tag</option>
            <option value="due" ${colorBy === 'due' ? 'selected' : ''}>Due Date Urgency</option>
            <option value="percent" ${colorBy === 'percent' ? 'selected' : ''}>% Complete</option>
            <option value="priority" ${colorBy === 'priority' ? 'selected' : ''}>Priority</option>
            <option value="touches30d" ${colorBy === 'touches30d' ? 'selected' : ''}>Touch Freq (Last 30d)</option>
            <option value="touches365d" ${colorBy === 'touches365d' ? 'selected' : ''}>Touch Freq (Last Year)</option>
            <option value="recency" ${colorBy === 'recency' ? 'selected' : ''}>Size-Weighted Recency</option>
          </select>
        </label>

        ${
          layoutMode === 'treemap'
            ? `<label class="small muted">Area Size:
                <select id="tm-size" class="select">
                  <option value="score" ${sizeBy === 'score' ? 'selected' : ''}>Bubble Score</option>
                  <option value="staleness" ${sizeBy === 'staleness' ? 'selected' : ''}>Neglect / Staleness (Inspire)</option>
                  <option value="docChars" ${sizeBy === 'docChars' ? 'selected' : ''}>Doc Size (Depth)</option>
                  <option value="effort" ${sizeBy === 'effort' ? 'selected' : ''}>Remaining Effort</option>
                  <option value="equal" ${sizeBy === 'equal' ? 'selected' : ''}>Equal Size</option>
                </select>
              </label>`
            : ''
        }
      </div>

      <div class="toolbar-group">
        <select id="tm-filter-scope" class="select" aria-label="Filter by workspace scope">
          <option value="all" ${filterScope === 'all' ? 'selected' : ''}>Scope: All</option>
          <option value="personal" ${filterScope === 'personal' ? 'selected' : ''}>🔒 Personal Only</option>
          <option value="shared" ${filterScope === 'shared' ? 'selected' : ''}>👥 Shared Only</option>
          ${allHubs
            .filter((h) => h.id !== PERSONAL_HUB_ID)
            .map((h) => `<option value="${esc(h.id)}" ${filterScope === h.id ? 'selected' : ''}>👥 ${esc(h.label)}</option>`)
            .join('')}
        </select>
        <select id="tm-filter-cat" class="select" aria-label="Filter by category">
          ${categories.map((c) => `<option value="${esc(c)}" ${filterCategory === c ? 'selected' : ''}>Category: ${esc(c)}</option>`).join('')}
        </select>
        <select id="tm-filter-tag" class="select" aria-label="Filter by tag">
          ${allTags.map((t) => `<option value="${esc(t)}" ${filterTag === t ? 'selected' : ''}>Tag: ${t === 'All' ? 'All' : '#' + esc(t)}</option>`).join('')}
        </select>
        <select id="tm-filter-win" class="select" aria-label="Filter by window">
          <option value="all" ${filterWindow === 'all' ? 'selected' : ''}>All Projects</option>
          <option value="due14" ${filterWindow === 'due14' ? 'selected' : ''}>Due ≤ 14 days</option>
          <option value="dormant30" ${filterWindow === 'dormant30' ? 'selected' : ''}>Dormant > 30d (Revisit!)</option>
          <option value="active" ${filterWindow === 'active' ? 'selected' : ''}>Active Only</option>
        </select>
        <button id="btn-tm-categories" class="btn btn-sm btn-secondary" title="Add, rename, recolor, or delete categories">🎨 Categories</button>
      </div>
    </div>

    ${
      enriched.length === 0
        ? `<div class="card"><p class="muted">No projects match the current filters. Try clearing a filter or creating a new 4-tab Project Doc.</p></div>`
        : layoutMode === 'treemap'
        ? `<div class="treemap-stage" role="region" aria-label="Project Portfolio Treemap">
            ${rects
              .map(({ project, metrics, color, x, y, w, h }) => {
                const compact = w < 22 || h < 24;
                return `
                  <button
                    class="treemap-tile"
                    data-open-project="${project.id}"
                    style="left:${x}%;top:${y}%;width:${w}%;height:${h}%;background:${color}"
                    title="${esc(project.title)} — ${esc(project.category)} | Score ${Math.round(metrics.score * 100)} | ${metrics.percentComplete}% done | Last touched ${metrics.daysSinceTouch}d ago (weighted age ${metrics.weightedAgeDays}d)"
                  >
                    <div>
                      <div class="treemap-tile-meta" style="margin-bottom:4px">
                        <span>${esc(project.category)}</span>
                        ${isSharedItem(project) ? `<span>👥 ${esc(getHubBadgeLabel(state, project.hubId))}</span>` : ''}
                        <span>#${esc(project.primaryTag)}</span>
                      </div>
                      <div class="treemap-tile-title">${esc(project.title)}</div>
                    </div>
                    ${
                      compact
                        ? `<div class="treemap-tile-meta"><span>${metricPill(metrics)}</span></div>`
                        : `<div>
                            <div class="treemap-tile-meta">
                              <span>${metricPill(metrics)}</span>
                              <span>· ${metrics.touches30d} edits/mo</span>
                              <span>· ${metrics.docChars} chars</span>
                            </div>
                            <div class="treemap-progress"><span style="width:${metrics.percentComplete}%"></span></div>
                          </div>`
                    }
                  </button>
                `;
              })
              .join('')}
          </div>`
        : `<div class="waffle-grid">
            ${rects
              .map(
                ({ project, metrics, color }) => `
                  <button class="waffle-tile" style="background:${color}" data-open-project="${project.id}">
                    <div>
                      <div class="treemap-tile-meta" style="margin-bottom:5px">
                        <span>${esc(project.category)}</span>
                        ${isSharedItem(project) ? `<span>👥 ${esc(getHubBadgeLabel(state, project.hubId))}</span>` : ''}
                        <span>#${esc(project.primaryTag)}</span>
                      </div>
                      <div class="treemap-tile-title">${esc(project.title)}</div>
                    </div>
                    <div>
                      <div class="treemap-tile-meta">
                        <span>${metricPill(metrics)}</span>
                        <span>· Score ${Math.round(metrics.score * 100)}</span>
                      </div>
                      <div class="treemap-progress"><span style="width:${metrics.percentComplete}%"></span></div>
                    </div>
                  </button>
                `
              )
              .join('')}
          </div>`
    }

    <div class="legend-bar">
      <strong>Legend (${esc(colorBy)}):</strong>
      ${
        colorBy === 'category'
          ? Object.entries(catMap)
              .map(
                ([cat, col]) =>
                  `<span class="legend-swatch"><span class="legend-dot" style="background:${col}"></span>${esc(cat)}</span>`
              )
              .join('')
          : `<span class="legend-swatch"><span class="legend-dot" style="background:${heatColor(0.1, colorBy === 'due' || colorBy === 'priority' ? 'urgency' : 'progress')}"></span>Low</span>
             <span class="legend-swatch"><span class="legend-dot" style="background:${heatColor(0.55, colorBy === 'due' || colorBy === 'priority' ? 'urgency' : 'progress')}"></span>Medium</span>
             <span class="legend-swatch"><span class="legend-dot" style="background:${heatColor(0.95, colorBy === 'due' || colorBy === 'priority' ? 'urgency' : 'progress')}"></span>High</span>`
      }
      <span style="margin-left:auto" class="dim">Tip: Try <strong>Area Size → Neglect / Staleness</strong> to rediscover dormant interests.</span>
    </div>
  `;

  container.querySelectorAll('[data-layout]').forEach((btn) =>
    btn.addEventListener('click', () => {
      layoutMode = btn.dataset.layout;
      renderTreemapView(container, ctx);
    })
  );

  container.querySelector('#tm-color')?.addEventListener('change', (e) => {
    colorBy = e.target.value;
    renderTreemapView(container, ctx);
  });

  container.querySelector('#tm-size')?.addEventListener('change', (e) => {
    sizeBy = e.target.value;
    renderTreemapView(container, ctx);
  });

  container.querySelector('#tm-filter-scope')?.addEventListener('change', (e) => {
    filterScope = e.target.value;
    renderTreemapView(container, ctx);
  });

  container.querySelector('#tm-filter-cat')?.addEventListener('change', (e) => {
    filterCategory = e.target.value;
    renderTreemapView(container, ctx);
  });

  container.querySelector('#tm-filter-tag')?.addEventListener('change', (e) => {
    filterTag = e.target.value;
    renderTreemapView(container, ctx);
  });

  container.querySelector('#tm-filter-win')?.addEventListener('change', (e) => {
    filterWindow = e.target.value;
    renderTreemapView(container, ctx);
  });

  container.querySelector('#btn-tm-categories')?.addEventListener('click', () => {
    ctx.openCategoriesManager();
  });

  container.querySelectorAll('[data-open-project]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      const id = btn.dataset.openProject;
      if (e.ctrlKey || e.metaKey) {
        const proj = state.projects.find((p) => p.id === id);
        if (proj?.docUrl) window.open(proj.docUrl, '_blank', 'noopener');
      } else {
        ctx.openProject(id);
      }
    })
  );
}
