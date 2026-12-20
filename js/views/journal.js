// Chronological Journal Doc Scraper/Router + Coalescing Idea Bins View

import { parseJournalBlocks } from '../router.js';
import { esc } from '../ui.js';

export function renderJournalView(container, ctx) {
  const { state } = ctx;
  const mode = state.settings.journalRouteMode || 'stamp';
  const blocks = parseJournalBlocks(state.journalText || '');
  const pendingTagged = blocks.filter(
    (b) => b.type !== 'date_header' && b.tags.length > 0 && !b.alreadyRouted
  ).length;
  const untagged = blocks.filter((b) => b.type !== 'date_header' && b.tags.length === 0);

  container.innerHTML = `
    <div class="toolbar">
      <div>
        <h1 style="margin:0;font-size:19px">✎ Chronological Journal Doc &amp; Tag Router</h1>
        <p class="muted small" style="margin:2px 0 0">
          Write naturally in <code>Journal_Inbox.gdoc</code> using <code>#project-tag</code> or <code>## Heading #tag #research</code>. The scraper extracts blocks into target Project Docs or Incubator Idea Bins idempotently.
        </p>
      </div>
      <div class="toolbar-group">
        <div class="chip-group">
          <button class="chip ${mode === 'stamp' ? 'active' : ''}" data-route-mode="stamp" title="Keep entries in Journal marked ✓ [→ Target]">Stamp &amp; Link</button>
          <button class="chip ${mode === 'archive' ? 'active' : ''}" data-route-mode="archive" title="Move routed entries to Archived tab">Move to Archive</button>
        </div>
        <button id="btn-run-router" class="btn btn-primary">
          ⚡ Scrape &amp; Route Journal (${pendingTagged} pending)
        </button>
      </div>
    </div>

    <div class="journal-grid">
      <!-- Left: Editable Chronological Journal_Inbox.gdoc -->
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">📄 Journal_Inbox.gdoc (Live Editable Scratchpad)</h2>
          <span class="badge ${pendingTagged > 0 ? 'badge-accent' : 'badge-success'}">
            ${pendingTagged > 0 ? `${pendingTagged} tagged block${pendingTagged === 1 ? '' : 's'} ready` : 'All tagged blocks routed'}
          </span>
        </div>

        <textarea id="journal-editor" class="journal-textarea">${esc(state.journalText || '')}</textarea>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px">
          <div class="small muted">
            Known project tags:
            ${state.projects.map((p) => `<code>#${esc(p.primaryTag)}</code>`).join(' ')}
          </div>
          <button id="btn-save-journal" class="btn btn-sm btn-secondary">Save Journal Draft</button>
        </div>

        ${
          state.journalArchive
            ? `<details style="margin-top:12px">
                <summary class="small muted" style="cursor:pointer">Archived Routed Blocks (${state.journalArchive.split('\n\n').length})</summary>
                <pre class="code-block" style="margin-top:8px">${esc(state.journalArchive)}</pre>
              </details>`
            : ''
        }
      </section>

      <!-- Right: Incubator Idea Bins + Untagged Triage + Recent Routing Log -->
      <div style="display:flex;flex-direction:column;gap:14px">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">🌱 Coalescing Idea Bins (${state.ideaBins.length})</h2>
            <span class="muted small">New #tags collect here until ready</span>
          </div>
          ${
            state.ideaBins.length === 0
              ? `<p class="muted small">No incubating bins. Tag a thought with any new <code>#topic</code> and click Scrape &amp; Route!</p>`
              : state.ideaBins
                  .map(
                    (bin) => `
                      <div class="bin-card">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">
                          <div>
                            <strong style="font-size:14px">#${esc(bin.tag)}</strong>
                            <span class="badge badge-purple" style="margin-left:6px">${bin.snippets.length} snippet${bin.snippets.length === 1 ? '' : 's'}</span>
                          </div>
                          <button class="btn btn-xs btn-primary" data-promote-bin="${bin.id}">
                            Promote → 4-Tab Project Doc
                          </button>
                        </div>
                        <div class="row-list small">
                          ${bin.snippets
                            .map(
                              (sn) => `
                                <div class="row-item" style="white-space:pre-wrap">
                                  <span>${esc(sn.text)}</span>
                                </div>
                              `
                            )
                            .join('')}
                        </div>
                      </div>
                    `
                  )
                  .join('')
          }
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">📥 Untagged Journal Thoughts (${untagged.length})</h2>
            <span class="muted small">Add a #tag in the Journal when ready</span>
          </div>
          <div class="row-list small">
            ${
              untagged.length === 0
                ? `<div class="muted">No untagged paragraphs waiting.</div>`
                : untagged
                    .map(
                      (u) => `
                        <div class="row-item">
                          <span>${esc(u.raw)}</span>
                        </div>
                      `
                    )
                    .join('')
            }
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">✓ Recent Idempotent Routing Log</h2>
            <span class="muted small">${state.routedBlocks.length} tracked hashes</span>
          </div>
          <div class="row-list small">
            ${
              state.routedBlocks.length === 0
                ? `<div class="muted">Click <strong>Scrape &amp; Route Journal</strong> above to test extraction!</div>`
                : state.routedBlocks
                    .slice()
                    .reverse()
                    .slice(0, 6)
                    .map(
                      (rb) => `
                        <div class="row-item">
                          <span>→ <strong>${esc(rb.targetTitle)}</strong> (${esc(rb.targetTab)})</span>
                          <span class="muted">${esc(rb.hash)}</span>
                        </div>
                      `
                    )
                    .join('')
            }
          </div>
        </section>
      </div>
    </div>
  `;

  const editor = container.querySelector('#journal-editor');

  container.querySelectorAll('[data-route-mode]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.setJournalRouteMode(btn.dataset.routeMode))
  );

  container.querySelector('#btn-save-journal')?.addEventListener('click', () => {
    ctx.updateJournalText(editor.value);
  });

  container.querySelector('#btn-run-router')?.addEventListener('click', () => {
    ctx.updateJournalText(editor.value, true);
    ctx.triggerJournalRouter();
  });

  container.querySelectorAll('[data-promote-bin]').forEach((btn) =>
    btn.addEventListener('click', () => ctx.promoteIdeaBin(btn.dataset.promoteBin))
  );
}
