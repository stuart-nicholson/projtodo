// Today Command Center View (2026.06.12 Bento Dashboard + Free-Gap Matcher + Full In-App CRUD)

import { getHubBadgeLabel, getUserDisplayName, isDriMine, isSharedItem } from '../hubs.js';
import { computeCalendarFreeGaps, describePeriodicRule } from '../schedule.js';
import { computeProjectMetrics, daysBetween, getCategoryColor } from '../scoring.js';
import {
  calendarDaysDiff,
  DEFAULT_TIME_ZONE,
  esc,
  formatDuration,
  formatYmdDash,
  formatYmdDot,
  subtractMinutesFromHHMM
} from '../ui.js';

let timeFilterMax = 'next_gap'; // 'next_gap' | 10 | 15 | 30 | 'async'
let inboxFilter = 'All';
let showAllPeriodic = false;
let showAddPeriodicForm = false;
let showAddFriendForm = false;

export function renderTodayView(container, ctx) {
  const { state, refNowMs, refDateStr } = ctx;
  const tz = state.settings?.timeZone || DEFAULT_TIME_ZONE;

  // Compute live free gaps between today's scheduled calendar events in app timeZone
  const freeGaps = computeCalendarFreeGaps(state.calendarEvents, refNowMs, tz);
  const nextGap = freeGaps[0] || null;
  const activeMaxMin =
    timeFilterMax === 'next_gap' ? (nextGap ? nextGap.durationMin : 30) : Number(timeFilterMax);

  // Compute project metrics for Today's focus treemap
  const scoredProjects = state.projects
    .map((p) => ({
      project: p,
      metrics: computeProjectMetrics(p, state, refNowMs, state.settings.scorePreset)
    }))
    .sort((a, b) => b.metrics.score - a.metrics.score);

  const missingDriCount = state.calendarEvents.filter(
    (e) => e.category === 'kids' && (e.dropoffDri === 'Unassigned' || e.pickupDri === 'Unassigned')
  ).length;

  // Pantry state evaluation (explicit LOW vs predicted depletion >= 85% of median cycle)
  const pantryView = state.pantryItems
    .map((item) => {
      const daysSince = Math.round(daysBetween(item.lastBoughtAt, refNowMs));
      const ratio = item.medianCycleDays > 0 ? daysSince / item.medianCycleDays : 0;
      const predictedLow = item.state !== 'LOW' && ratio >= 0.85;
      return { ...item, daysSince, ratio, predictedLow };
    })
    .sort((a, b) => {
      const rank = (x) => (x.state === 'LOW' ? 0 : x.predictedLow ? 1 : 2);
      return rank(a) - rank(b) || b.ratio - a.ratio;
    });

  const lowPantryNames = pantryView.filter((p) => p.state === 'LOW').map((p) => p.name);

  // Periodic tasks with lead-window continuous ambient awareness (timezone-safe calendar diff!)
  const periodicView = state.periodicTasks
    .map((pt) => {
      const diff = calendarDaysDiff(pt.nextDueAt, refNowMs, tz);
      const daysLeft = diff !== null ? diff : 0;
      const inLeadWindow = daysLeft <= (pt.leadWindowDays ?? 3);
      const rampClass = daysLeft <= 0 ? 'ramp-urgent' : daysLeft <= 2 ? 'ramp-amber' : 'ramp-calm';
      const dueDot = formatYmdDot(pt.nextDueAt, tz, refNowMs);
      return { ...pt, daysLeft, inLeadWindow, rampClass, dueDot };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft);

  const visiblePeriodic = showAllPeriodic ? periodicView : periodicView.filter((p) => p.inLeadWindow);

  // Multi-inbox GTD flagged emails
  const activeEmails = state.flaggedEmails.filter((e) => !e.done);
  const filteredEmails =
    inboxFilter === 'All' ? activeEmails : activeEmails.filter((e) => e.account === inboxFilter);

  // Friends sorted oldest-first by days since last contact
  const friendsSorted = state.friends
    .map((f) => {
      const daysSince = Math.round(daysBetween(f.lastContactedAt, refNowMs));
      const overdueRatio = f.targetCadenceDays > 0 ? daysSince / f.targetCadenceDays : 1;
      return { ...f, daysSince, overdueRatio };
    })
    .sort((a, b) => b.daysSince - a.daysSince);

  // Quick-fit steps (live free gap, short time pockets, or kick-off async_trigger steps)
  const quickFitTasks = state.tasks
    .filter((t) => t.status !== 'done')
    .filter((t) =>
      timeFilterMax === 'async'
        ? t.executionMode === 'async_trigger' || t.executionMode === 'parallel_human'
        : (t.activeMin || 15) <= activeMaxMin
    )
    .slice(0, 6);

  const activeNags = state.nags.filter((n) => !n.done);
  const todayInputVal = formatYmdDash(refNowMs, tz);

  container.innerHTML = `
    <div class="today-hero">
      <div>
        <h1>Today Command Center <span class="muted" style="font-weight:500">· ${esc(refDateStr)}</span></h1>
        <p class="muted small" style="margin:2px 0 0">
          ${missingDriCount > 0 ? `<span class="badge badge-danger">⚠ ${missingDriCount} Kid Leg Missing DRI</span>` : `<span class="badge badge-success">✓ All Kid Pickups/Dropoffs Assigned</span>`}
          <span class="badge badge-warn" style="margin-left:6px">${lowPantryNames.length} Low Groceries</span>
          <span class="badge badge-accent" style="margin-left:6px">${activeEmails.length} Flagged Emails</span>
          <span class="badge badge-purple" style="margin-left:6px">${state.activeTimers.length} Running Background Task${state.activeTimers.length === 1 ? '' : 's'}</span>
        </p>
      </div>
      <div class="toolbar-group">
        <button class="btn btn-secondary btn-sm" data-nav="treemap">Open Full Portfolio Treemap →</button>
      </div>
    </div>

    <div class="bento-grid">
      <!-- LEFT COLUMN: Kids Schedule / Logistics, Quick-Fit Pockets, Active Projects Mini-Treemap -->
      <div class="bento-col">
        <!-- Kids Dropoff/Pickup & Scheduled Events -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📅 Today's Schedule, Kids Dropoff/Pickup &amp; Dual Alarms</h2>
            <span class="muted small">Selective alarms only when DRI = ${esc(getUserDisplayName(state))}</span>
          </div>
          <div>
            ${
              state.calendarEvents.length === 0
                ? `<div class="muted small">No upcoming events today — wide-open focus schedule!</div>`
                : state.calendarEvents
                    .map((ev) => {
                      const isKids = ev.category === 'kids';
                      const missingDrop = isKids && ev.dropoffDri === 'Unassigned';
                      const missingPick = isKids && ev.pickupDri === 'Unassigned';
                      const hasMissing = missingDrop || missingPick;
                      const startAlarm =
                        isDriMine(ev.dropoffDri, state) && ev.remindBeforeStartMin > 0
                          ? subtractMinutesFromHHMM(ev.startTime, ev.remindBeforeStartMin)
                          : null;
                      const endAlarm =
                        isDriMine(ev.pickupDri, state) && ev.remindBeforeEndMin > 0
                          ? subtractMinutesFromHHMM(ev.endTime, ev.remindBeforeEndMin)
                          : null;

                      return `
                        <div class="schedule-item ${hasMissing ? 'missing-dri' : ''}">
                          <div class="schedule-top">
                            <div>
                              <span class="schedule-time">${esc(ev.startTime)}–${esc(ev.endTime)}</span>
                              <strong style="margin-left:8px">${esc(ev.title)}</strong>
                              <span class="muted small" style="margin-left:6px">${esc(ev.location || '')}</span>
                            </div>
                            <div class="toolbar-group">
                              ${startAlarm ? `<span class="badge badge-accent" title="Native Google Calendar before-start reminder">🔔 Start ${startAlarm} (-${ev.remindBeforeStartMin}m)</span>` : ''}
                              ${endAlarm ? `<span class="badge badge-purple" title="Auto-synced Companion Calendar Event for before-end pickup reminder">🔔 End ${endAlarm} (-${ev.remindBeforeEndMin}m)</span>` : ''}
                            </div>
                          </div>
                          ${
                            isKids
                              ? `<div class="dri-bar">
                                  <span>Dropoff DRI:</span>
                                  <button class="btn btn-xs ${missingDrop ? 'btn-danger' : 'btn-secondary'}" data-cycle-dri="${ev.id}:dropoffDri" title="Click to cycle DRI (Me / Partner / Unassigned)">
                                    ${missingDrop ? '⚠ UNASSIGNED — Click to Claim' : esc(ev.dropoffDri)}
                                  </button>
                                  <span style="margin-left:8px">Pickup DRI:</span>
                                  <button class="btn btn-xs ${missingPick ? 'btn-danger' : 'btn-secondary'}" data-cycle-dri="${ev.id}:pickupDri" title="Click to cycle DRI (Me / Partner / Unassigned)">
                                    ${missingPick ? '⚠ UNASSIGNED — Click to Claim' : esc(ev.pickupDri)}
                                  </button>
                                </div>`
                              : `<div class="muted small">Scheduled focus block — free windows around this event feed the Time-Slot Matcher below.</div>`
                          }
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
          ${
            freeGaps.length > 0
              ? `<div class="small muted" style="margin-top:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center">
                  <strong>Open Windows:</strong>
                  ${freeGaps
                    .slice(0, 3)
                    .map(
                      (g) =>
                        `<span class="badge badge-success">${g.startStr}–${g.endStr} (${formatDuration(g.durationMin)})</span>`
                    )
                    .join('')}
                </div>`
              : ''
          }
        </section>

        <!-- Time-Slot & Parallel Kick-Off Matcher -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">⚡ Fit Into Free Windows &amp; Parallel Kick-Offs</h2>
            <div class="chip-group">
              ${
                nextGap
                  ? `<button class="chip ${timeFilterMax === 'next_gap' ? 'active' : ''}" data-time-filter="next_gap" title="Next free calendar window: ${nextGap.startStr}–${nextGap.endStr} before ${esc(nextGap.beforeEventTitle)}">
                      🗓 Next Gap (${formatDuration(nextGap.durationMin)})
                    </button>`
                  : ''
              }
              ${[
                { k: 10, lbl: '≤ 10m' },
                { k: 15, lbl: '≤ 15m' },
                { k: 30, lbl: '≤ 30m' },
                { k: 'async', lbl: '⚡ Parallel / Async' }
              ]
                .map(
                  (opt) =>
                    `<button class="chip ${String(timeFilterMax) === String(opt.k) ? 'active' : ''}" data-time-filter="${opt.k}">${opt.lbl}</button>`
                )
                .join('')}
            </div>
          </div>
          ${
            timeFilterMax === 'next_gap' && nextGap
              ? `<p class="muted small" style="margin:0 0 10px">
                  Showing steps that fit into your next open gap: <strong>${nextGap.startStr}–${nextGap.endStr} (${formatDuration(nextGap.durationMin)})</strong> before <em>${esc(nextGap.beforeEventTitle)}</em>.
                </p>`
              : ''
          }
          <div class="row-list">
            ${
              quickFitTasks.length === 0
                ? `<div class="muted small">No incomplete steps match this time pocket filter.</div>`
                : quickFitTasks
                    .map((t) => {
                      const proj = state.projects.find((p) => p.id === t.projectId);
                      const isAsync = t.executionMode === 'async_trigger';
                      const isRunning = state.activeTimers.some((tm) => tm.taskId === t.id);
                      return `
                        <div class="row-item">
                          <div class="row-main">
                            <input type="checkbox" data-toggle-task="${t.id}" aria-label="Complete ${esc(t.title)}" />
                            <div>
                              <div class="row-title">${esc(t.title)}</div>
                              <div class="muted small">
                                <span style="color:${getCategoryColor(proj?.category, state)}">●</span>
                                ${esc(proj?.title || 'Inbox')}
                                · <strong>${t.activeMin}m active</strong>
                                ${t.passiveMin ? ` + ${formatDuration(t.passiveMin)} unattended` : ''}
                              </div>
                            </div>
                          </div>
                          <div class="toolbar-group">
                            ${
                              isAsync
                                ? `<button class="btn btn-xs ${isRunning ? 'btn-secondary' : 'btn-primary'}" data-start-timer="${t.id}">
                                    ${isRunning ? '⏱ Running' : '▶ Start Async'}
                                  </button>`
                                : t.executionMode === 'parallel_human'
                                ? `<span class="badge badge-cyan">Parallel OK</span>`
                                : ''
                            }
                            ${proj ? `<button class="btn btn-xs btn-ghost" data-open-project="${proj.id}">Doc →</button>` : ''}
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </section>

        <!-- Active Projects Mini-Treemap (By Due Date & Attention) -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">▦ Priority &amp; Attention Focus Blocks</h2>
            <span class="muted small">Click a block to open its 4-Tab Project Doc</span>
          </div>
          <div class="mini-treemap">
            ${scoredProjects
              .slice(0, 6)
              .map(({ project, metrics }) => {
                const bg = getCategoryColor(project.category, state);
                const reason =
                  metrics.daysUntilDue !== null && metrics.daysUntilDue <= 14
                    ? `Due in ${Math.max(0, Math.round(metrics.daysUntilDue))}d`
                    : metrics.attention > 0.4
                    ? `High Attention`
                    : `Weighted age ${metrics.weightedAgeDays}d`;
                return `
                  <button class="mini-tile" style="background:${bg}" data-open-project="${project.id}">
                    <div style="display:flex;justify-content:space-between;gap:6px;width:100%">
                      <small>${esc(project.category)}${isSharedItem(project) ? ` · 👥 ${esc(getHubBadgeLabel(state, project.hubId))}` : ''}</small>
                      <small>${Math.round(metrics.score * 100)} pts</small>
                    </div>
                    <strong>${esc(project.title)}</strong>
                    <small>${reason} · ${metrics.percentComplete}% done</small>
                  </button>
                `;
              })
              .join('')}
          </div>
        </section>
      </div>

      <!-- RIGHT COLUMN: Nags, Pantry Low-Stock, Periodic Ambient Ramp, Flagged Emails, Friends -->
      <div class="bento-col">
        <!-- Nags & 1-Tap Pantry / Groceries -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🛒 Nags &amp; 1-Tap Low Groceries (Pantry)</h2>
            <span class="muted small">Tap stocked → Low · Tap Low → Bought!</span>
          </div>

          <div class="row-list" style="margin-bottom:10px">
            ${activeNags
              .map(
                (n) => `
                  <div class="row-item ramp-amber">
                    <div class="row-main">
                      <input type="checkbox" data-toggle-nag="${n.id}" aria-label="Complete nag" />
                      <span>${esc(n.title)}</span>
                    </div>
                    <div class="toolbar-group">
                      <span class="badge badge-warn">Nag</span>
                      <button class="btn btn-xs btn-ghost" data-delete-nag="${n.id}" title="Delete nag">✕</button>
                    </div>
                  </div>
                `
              )
              .join('')}
            ${
              lowPantryNames.length > 0
                ? `<div class="row-item ramp-urgent">
                    <div class="row-main">
                      <span>🛍</span>
                      <span><strong>Shopping List (Google Tasks Sync):</strong> ${esc(lowPantryNames.join(', '))}</span>
                    </div>
                    <span class="badge badge-danger">${lowPantryNames.length} Low</span>
                  </div>`
                : ''
            }
          </div>

          <form id="add-nag-form" style="display:flex;gap:6px;margin-bottom:12px">
            <input type="text" id="new-nag-title" class="input" style="flex:1" placeholder="Add quick nag (e.g. Send TY card, Call plumber)..." />
            <button type="submit" class="btn btn-sm btn-secondary">+ Nag</button>
          </form>

          <div class="pantry-grid">
            ${pantryView
              .map((item) => {
                const cls =
                  item.state === 'LOW' ? 'state-low' : item.predictedLow ? 'state-predict' : '';
                const statusTag =
                  item.state === 'LOW'
                    ? '🔴 LOW'
                    : item.predictedLow
                    ? '🟡 Due?'
                    : '🟢';
                return `
                  <button class="pantry-chip ${cls}" data-toggle-pantry="${item.id}" title="Last bought ${item.daysSince}d ago (typical cycle: ${item.medianCycleDays}d). Click to toggle LOW / Bought.">
                    <span>${statusTag}</span>
                    <strong>${esc(item.name)}</strong>
                    <span class="muted">${item.daysSince}d / ${item.medianCycleDays}d</span>
                  </button>
                `;
              })
              .join('')}
          </div>

          <form id="add-pantry-form" style="display:flex;gap:6px;margin-top:10px">
            <input type="text" id="new-pantry-name" class="input" style="flex:1" placeholder="Add staple (e.g. Oats, Oat Milk)..." />
            <button type="submit" class="btn btn-sm btn-secondary">+ Add Low</button>
          </form>
        </section>

        <!-- Periodic Tasks: Continuous Ambient Lead-Window Awareness -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🔄 Periodic Tasks (Ambient Awareness)</h2>
            <div class="toolbar-group">
              <button class="btn btn-xs btn-secondary" id="btn-toggle-add-periodic">
                ${showAddPeriodicForm ? 'Cancel' : '+ Add'}
              </button>
              <button class="btn btn-xs btn-ghost" id="btn-toggle-all-periodic">
                ${showAllPeriodic ? 'Lead Window Only' : `Show All (${periodicView.length})`}
              </button>
            </div>
          </div>

          ${
            showAddPeriodicForm
              ? `<form id="add-periodic-form" class="form-grid" style="margin-bottom:12px;padding:10px;border-radius:8px;background:var(--bg-input);border:1px solid var(--border)">
                  <input type="text" id="per-title" class="input" required placeholder="Task title (e.g. Pay HOA, Change water filter)" />
                  <div class="field-row">
                    <label class="field">
                      <span>Recurrence Rule</span>
                      <select id="per-mode" class="select">
                        <option value="after_completion">Every N days (after completion)</option>
                        <option value="weekly_day">Weekly on specific weekday</option>
                        <option value="monthly_day">Monthly on specific day</option>
                      </select>
                    </label>
                    <label class="field" id="per-param-wrap">
                      <span id="per-param-label">Every N Days</span>
                      <input type="number" id="per-param-val" class="input" value="30" min="1" max="365" />
                    </label>
                  </div>
                  <div class="field-row">
                    <label class="field">
                      <span>Ambient Lead Window (days before due)</span>
                      <input type="number" id="per-lead" class="input" value="5" min="0" max="60" />
                    </label>
                    <label class="field">
                      <span>Next Due Date</span>
                      <input type="date" id="per-due" class="input" value="${todayInputVal}" required />
                    </label>
                  </div>
                  <div style="display:flex;justify-content:flex-end">
                    <button type="submit" class="btn btn-sm btn-primary">Save Periodic Task</button>
                  </div>
                </form>`
              : ''
          }

          <div class="row-list">
            ${
              visiblePeriodic.length === 0
                ? `<div class="muted small">All clear inside your ambient lead windows! Click <strong>Show All</strong> to view upcoming items.</div>`
                : visiblePeriodic
                    .map((pt) => {
                      const dueLabel =
                        pt.daysLeft < 0
                          ? `${Math.abs(pt.daysLeft)}d overdue`
                          : pt.daysLeft === 0
                          ? 'Due Today'
                          : `${pt.daysLeft}d left`;
                      const badgeCls =
                        pt.daysLeft <= 0 ? 'badge-danger' : pt.daysLeft <= 2 ? 'badge-warn' : '';
                      return `
                        <div class="row-item ${pt.rampClass}">
                          <div class="row-main">
                            <button class="btn btn-xs btn-secondary" data-complete-periodic="${pt.id}" title="Log completion & advance next due date">✓</button>
                            <div>
                              <div class="row-title">${esc(pt.title)}</div>
                              <div class="muted small">${esc(describePeriodicRule(pt))} · due ${esc(pt.dueDot || '')} · ${pt.leadWindowDays}d lead</div>
                            </div>
                          </div>
                          <div class="toolbar-group">
                            <span class="badge ${badgeCls}">${dueLabel}</span>
                            <button class="btn btn-xs btn-ghost" data-delete-periodic="${pt.id}" title="Remove periodic task">✕</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </section>

        <!-- Multi-Inbox Flagged Emails (GTD) -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">✉ Flagged Emails Across Inboxes (GTD)</h2>
            <div class="chip-group">
              ${['All', 'Work', 'Personal']
                .map(
                  (acc) =>
                    `<button class="chip ${inboxFilter === acc ? 'active' : ''}" data-inbox-filter="${acc}">${acc}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="row-list">
            ${
              filteredEmails.length === 0
                ? `<div class="muted small">Inbox zero for flagged GTD threads!</div>`
                : filteredEmails
                    .map((em) => {
                      const age = Math.round(daysBetween(em.receivedAt, refNowMs));
                      return `
                        <div class="row-item">
                          <div class="row-main">
                            <span class="badge ${em.account === 'Work' ? 'badge-purple' : 'badge-cyan'}">${esc(em.account)}</span>
                            <div style="min-width:0">
                              <div class="row-title">${esc(em.subject)}</div>
                              <div class="muted small">${esc(em.from)} · ${age}d ago</div>
                            </div>
                          </div>
                          <div class="toolbar-group">
                            <a href="${esc(em.url)}" target="_blank" rel="noopener" class="btn btn-xs btn-ghost">Open ↗</a>
                            <button class="btn btn-xs btn-secondary" data-clear-email="${em.id}" title="Mark handled">✓</button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </section>

        <!-- Check In With Friends (Oldest First) -->
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">👋 Check In With Friends (Oldest First)</h2>
            <button class="btn btn-xs btn-secondary" id="btn-toggle-add-friend">
              ${showAddFriendForm ? 'Cancel' : '+ Add Friend'}
            </button>
          </div>

          ${
            showAddFriendForm
              ? `<form id="add-friend-form" class="form-grid" style="margin-bottom:12px;padding:10px;border-radius:8px;background:var(--bg-input);border:1px solid var(--border)">
                  <div class="field-row">
                    <label class="field">
                      <span>Name</span>
                      <input type="text" id="fr-name" class="input" required placeholder="e.g. Taylor C." />
                    </label>
                    <label class="field">
                      <span>Target Cadence (days)</span>
                      <input type="number" id="fr-cadence" class="input" value="60" min="7" max="365" />
                    </label>
                  </div>
                  <div class="field-row">
                    <label class="field">
                      <span>Email (optional — auto-detects sent mail)</span>
                      <input type="email" id="fr-email" class="input" placeholder="taylor@example.com" />
                    </label>
                    <label class="field">
                      <span>Note / Topic</span>
                      <input type="text" id="fr-note" class="input" placeholder="Ask about new job / hiking trip" />
                    </label>
                  </div>
                  <div style="display:flex;justify-content:flex-end">
                    <button type="submit" class="btn btn-sm btn-primary">Add Friend</button>
                  </div>
                </form>`
              : ''
          }

          <div class="row-list">
            ${friendsSorted
              .map((fr) => {
                const isOverdue = fr.daysSince >= fr.targetCadenceDays;
                return `
                  <div class="row-item ${isOverdue ? 'ramp-amber' : ''}">
                    <div class="row-main">
                      <div>
                        <div class="row-title">
                          <strong>${esc(fr.name)}</strong>
                          <span class="badge ${isOverdue ? 'badge-warn' : ''}" style="margin-left:6px">${fr.daysSince}d ago</span>
                        </div>
                        <div class="muted small">${esc(fr.note || fr.email || '')} · target ${fr.targetCadenceDays}d</div>
                      </div>
                    </div>
                    <div class="toolbar-group">
                      <button class="btn btn-xs btn-secondary" data-checkin-friend="${fr.id}">✓ Checked In</button>
                      <button class="btn btn-xs btn-ghost" data-delete-friend="${fr.id}" title="Remove friend">✕</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </section>
      </div>
    </div>
  `;

  // Wire event handlers
  container.querySelectorAll('[data-nav]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.nav))
  );

  container.querySelectorAll('[data-open-project]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.openProject(btn.dataset.openProject))
  );

  container.querySelectorAll('[data-cycle-dri]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const [evId, field] = btn.dataset.cycleDri.split(':');
      ctx.cycleCalendarDri(evId, field);
    })
  );

  container.querySelectorAll('[data-time-filter]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const val = btn.dataset.timeFilter;
      timeFilterMax = val === 'async' || val === 'next_gap' ? val : Number(val);
      renderTodayView(container, ctx);
    })
  );

  container.querySelectorAll('[data-toggle-task]').forEach((cb) =>
    cb.addEventListener('change', () => ctx.toggleTaskDone(cb.dataset.toggleTask))
  );

  container.querySelectorAll('[data-start-timer]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.startAsyncTimer(btn.dataset.startTimer))
  );

  container.querySelectorAll('[data-toggle-nag]').forEach((cb) =>
    cb.addEventListener('change', () => ctx.toggleNagDone(cb.dataset.toggleNag))
  );

  container.querySelectorAll('[data-delete-nag]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.deleteNag(btn.dataset.deleteNag))
  );

  container.querySelector('#add-nag-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = container.querySelector('#new-nag-title');
    const title = inp.value.trim();
    if (!title) return;
    ctx.addNag(title);
    inp.value = '';
  });

  container.querySelectorAll('[data-toggle-pantry]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.togglePantryItem(btn.dataset.togglePantry))
  );

  container.querySelector('#add-pantry-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#new-pantry-name');
    const name = input.value.trim();
    if (!name) return;
    ctx.addPantryItem(name, 'LOW');
    input.value = '';
  });

  // Periodic CRUD
  container.querySelector('#btn-toggle-add-periodic')?.addEventListener('click', () => {
    showAddPeriodicForm = !showAddPeriodicForm;
    renderTodayView(container, ctx);
    if (showAddPeriodicForm) {
      requestAnimationFrame(() => {
        const first = container.querySelector('#per-title');
        if (first) {
          first.focus();
          first.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    }
  });

  container.querySelector('#per-mode')?.addEventListener('change', (e) => {
    const mode = e.target.value;
    const lbl = container.querySelector('#per-param-label');
    const inp = container.querySelector('#per-param-val');
    if (mode === 'weekly_day') {
      lbl.textContent = 'Weekday (0=Sun..6=Sat)';
      inp.min = '0';
      inp.max = '6';
      inp.value = '2';
    } else if (mode === 'monthly_day') {
      lbl.textContent = 'Day of Month (1..31)';
      inp.min = '1';
      inp.max = '31';
      inp.value = '1';
    } else {
      lbl.textContent = 'Every N Days';
      inp.min = '1';
      inp.max = '365';
      inp.value = '30';
    }
  });

  container.querySelector('#add-periodic-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = container.querySelector('#per-title').value.trim();
    if (!title) return;
    const recurMode = container.querySelector('#per-mode').value;
    const paramVal = Number(container.querySelector('#per-param-val').value);
    const leadWindowDays = Number(container.querySelector('#per-lead').value) || 3;
    const rawDue = container.querySelector('#per-due').value || todayInputVal;
    const nextDueAt = formatYmdDot(rawDue, tz, refNowMs);

    ctx.addPeriodicTask({
      title,
      recurMode,
      cadenceDays: recurMode === 'after_completion' ? Math.max(1, paramVal) : recurMode === 'weekly_day' ? 7 : 30,
      dayOfWeek: recurMode === 'weekly_day' ? Math.max(0, Math.min(6, paramVal)) : undefined,
      dayOfMonth: recurMode === 'monthly_day' ? Math.max(1, Math.min(31, paramVal)) : undefined,
      leadWindowDays,
      nextDueAt
    });
    showAddPeriodicForm = false;
  });

  container.querySelector('#btn-toggle-all-periodic')?.addEventListener('click', () => {
    showAllPeriodic = !showAllPeriodic;
    renderTodayView(container, ctx);
  });

  container.querySelectorAll('[data-complete-periodic]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.completePeriodicTask(btn.dataset.completePeriodic))
  );

  container.querySelectorAll('[data-delete-periodic]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.deletePeriodicTask(btn.dataset.deletePeriodic))
  );

  // Emails
  container.querySelectorAll('[data-inbox-filter]').forEach((btn) =>
    btn.addEventListener('click', () => {
      inboxFilter = btn.dataset.inboxFilter;
      renderTodayView(container, ctx);
    })
  );

  container.querySelectorAll('[data-clear-email]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.clearFlaggedEmail(btn.dataset.clearEmail))
  );

  // Friends CRUD
  container.querySelector('#btn-toggle-add-friend')?.addEventListener('click', () => {
    showAddFriendForm = !showAddFriendForm;
    renderTodayView(container, ctx);
    if (showAddFriendForm) {
      requestAnimationFrame(() => {
        const first = container.querySelector('#fr-name');
        if (first) {
          first.focus();
          first.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      });
    }
  });

  container.querySelector('#add-friend-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = container.querySelector('#fr-name').value.trim();
    if (!name) return;
    ctx.addFriend({
      name,
      email: container.querySelector('#fr-email').value.trim(),
      targetCadenceDays: Number(container.querySelector('#fr-cadence').value) || 60,
      note: container.querySelector('#fr-note').value.trim()
    });
    showAddFriendForm = false;
  });

  container.querySelectorAll('[data-checkin-friend]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.checkInFriend(btn.dataset.checkinFriend))
  );

  container.querySelectorAll('[data-delete-friend]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.deleteFriend(btn.dataset.deleteFriend))
  );
}
