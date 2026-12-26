// Rich Realistic Demo Dataset anchored to Friday, 2026-06-12

import { DEFAULT_CATEGORIES } from './scoring.js';

export const DEMO_REF_ISO = '2026-06-12T09:15:00-07:00';

export function createSeedState() {
  const refMs = Date.parse(DEMO_REF_ISO);
  const daysAgo = (d) => new Date(refMs - d * 86400000).toISOString();
  const daysFromNow = (d) => new Date(refMs + d * 86400000).toISOString().slice(0, 10).replace(/-/g, '.');

  return {
    settings: {
      theme: 'dark',
      timeZone: 'America/Los_Angeles',
      useDemoDate: true,
      demoDateIso: DEMO_REF_ISO,
      scorePreset: 'balanced',
      journalRouteMode: 'stamp',
      treemapClickMode: 'detail', // 'detail' | 'doc'
      zoomLevel: 1, // 0..3
      webAppUrl: '',
      syncToken: '',
      autoPush: true,
      lastSyncedAt: null,
      remoteMeta: null
    },

    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c, updatedAt: daysAgo(30) })),

    projects: [
      {
        id: 'PT-101',
        title: 'Canada Summer Trip',
        category: 'Travel',
        primaryTag: 'canada-trip',
        tags: ['canada-trip', 'family', 'summer'],
        status: 'active',
        priority: 0.78,
        manualBoost: 0,
        dueAt: daysFromNow(14),
        lexorank: 1000,
        docUrl: 'https://docs.google.com/document/d/demo-canada-trip/edit',
        links: [
          { type: 'gdoc', label: 'Canada Trip Master Doc', url: 'https://docs.google.com/document/d/demo-canada-trip/edit' },
          { type: 'gsheet', label: 'Packing & Budget Sheet', url: 'https://docs.google.com/spreadsheets/d/demo-canada-budget/edit' }
        ],
        createdAt: daysAgo(75),
        tabs: {
          Summary: `Category: Travel\nTags: #canada-trip #family\nStatus: Active\nDue: ${daysFromNow(14)}\n\nTwo-week family trip across Ontario & Quebec — visit family, check cottage logistics, and handle cross-border errands.`,
          Milestones: `- [x] Book flights & rental minivan\n- [x] Confirm cottage dates with cousins\n- [ ] Renew passports / check Nexus status [15m]\n- [ ] Buy travel SIM & offline maps [10m]\n- [ ] Pack camping & rain gear [45m]`,
          Log: `2026-06-10: Confirmed ferry booking window.\n2026-06-05: Checked car-seat rules for rental agency.`,
          Research: `Stops to consider:\n- Algonquin Park west gate canoe rental\n- Montreal bagel & bakery map\n- Cross-border duty allowance limits`
        }
      },
      {
        id: 'PT-102',
        title: '3D Printer Enclosure & Air Filter',
        category: 'Hardware',
        primaryTag: '3d-enclosure',
        tags: ['3d-enclosure', '3dprint', 'maker'],
        status: 'active',
        priority: 0.68,
        manualBoost: 0.05,
        dueAt: daysFromNow(10),
        lexorank: 2000,
        docUrl: 'https://docs.google.com/document/d/demo-3d-enclosure/edit',
        links: [
          { type: 'gdoc', label: 'Enclosure Build Doc', url: 'https://docs.google.com/document/d/demo-3d-enclosure/edit' },
          { type: 'gsheet', label: 'BOM & Filament Log', url: 'https://docs.google.com/spreadsheets/d/demo-bom/edit' }
        ],
        createdAt: daysAgo(45),
        tabs: {
          Summary: `Category: Hardware\nTags: #3d-enclosure #3dprint\nStatus: Active\n\nBuild an acrylic Lack enclosure with Nevermore carbon filter and temperature sensor for ABS/ASA printing.`,
          Milestones: `- [x] Cut acrylic side panels\n- [x] Print corner brackets (PETG)\n- [ ] Print fan shroud v2 (10m prep + 180m print) [10m] [@async:180m]\n- [ ] Wire 24V buck converter & thermal cutoff [30m]\n- [ ] Seal door seams with foam tape [20m]`,
          Log: `2026-06-11: Updated CAD clearance on filter lid by 1.5mm after test fit.\n2026-06-08: Received HEPA + activated carbon pellets.`,
          Research: `Carbon filter specs:\n- Use acid-free activated carbon pellets (never aquarium carbon)\n- 5015 blower fan PWM curve @ 60% keeps noise < 42 dBA`
        }
      },
      {
        id: 'PT-103',
        title: 'Q3 Platform Architecture Rollout',
        category: 'Work',
        primaryTag: 'work-q3',
        tags: ['work-q3', 'architecture', 'sync'],
        status: 'active',
        priority: 0.88,
        manualBoost: 0,
        dueAt: daysFromNow(6),
        lexorank: 3000,
        docUrl: 'https://docs.google.com/document/d/demo-work-q3/edit',
        links: [
          { type: 'gdoc', label: 'Q3 RFC Draft', url: 'https://docs.google.com/document/d/demo-work-q3/edit' },
          { type: 'gslide', label: 'Leadership Deck', url: 'https://docs.google.com/presentation/d/demo-q3-deck/edit' }
        ],
        createdAt: daysAgo(32),
        tabs: {
          Summary: `Category: Work\nTags: #work-q3 #architecture\nStatus: Active\nDue: ${daysFromNow(6)}\n\nFinalize Q3 reliability milestones, quota budget, and rollout plan ahead of leadership sign-off.`,
          Milestones: `- [x] Draft RFC v1 & circulate\n- [x] Benchmark sync latency under load\n- [ ] Address Sarah's security review comments [25m]\n- [ ] Update Q3 budget slide before sign-off [15m]\n- [ ] Run dry-run deployment pipeline [10m] [@async:45m]`,
          Log: `2026-06-11: Incorporated latency charts from staging run.\n2026-06-09: Reviewed trade-offs with infra leads.`,
          Research: `Quota & retry notes:\n- Batch writes cut API calls by 88%\n- Exponential backoff with jitter prevents thundering herd`
        }
      },
      {
        id: 'PT-104',
        title: 'Kitchen Pantry & Mudroom Storage',
        category: 'Home',
        primaryTag: 'home-storage',
        tags: ['home-storage', 'woodworking', 'home'],
        status: 'active',
        priority: 0.52,
        manualBoost: 0,
        dueAt: daysFromNow(35),
        lexorank: 4000,
        docUrl: 'https://docs.google.com/document/d/demo-home-storage/edit',
        links: [
          { type: 'gdoc', label: 'Mudroom Measurements & Sketch', url: 'https://docs.google.com/document/d/demo-home-storage/edit' }
        ],
        createdAt: daysAgo(90),
        tabs: {
          Summary: `Category: Home\nTags: #home-storage #woodworking\nStatus: Active\n\nAdd pull-out pantry bins and mudroom backpack cubbies before back-to-school.`,
          Milestones: `- [x] Measure mudroom alcove & stud spacing\n- [ ] Pick birch plywood & edge banding [20m]\n- [ ] Sand & apply poly coat to bench top [15m] [@async:240m]\n- [ ] Install heavy-duty coat hooks [25m]`,
          Log: `2026-05-24: Studs are 16" OC; need 3/4" Baltic birch.`,
          Research: `Slide hardware:\n- Blum Tandem 21" undermount soft-close\n- Need 1/2" side clearance`
        }
      },
      {
        id: 'PT-105',
        title: 'Family Photo Archive & Offsite Backup',
        category: 'Family',
        primaryTag: 'photo-backup',
        tags: ['photo-backup', 'family', 'home'],
        status: 'active',
        priority: 0.45,
        manualBoost: 0,
        dueAt: null,
        lexorank: 5000,
        docUrl: 'https://docs.google.com/document/d/demo-photo-backup/edit',
        links: [
          { type: 'gdoc', label: '3-2-1 Backup Playbook', url: 'https://docs.google.com/document/d/demo-photo-backup/edit' }
        ],
        createdAt: daysAgo(160),
        tabs: {
          Summary: `Category: Family\nTags: #photo-backup #family\nStatus: Active\n\nConsolidate 10 years of phone photos, dedupe RAWs, and verify encrypted offsite drive.`,
          Milestones: `- [x] Export Google Takeout archive 2016-2024\n- [ ] Run automated dedupe script [10m] [@async:120m]\n- [ ] Copy encrypted archive to cold SSD [15m] [@async:90m]\n- [ ] Store spare SSD at parents' house [10m]`,
          Log: `2026-04-12: Downloaded 240GB Takeout zips to NAS.`,
          Research: `Tools: Immich / rclone crypt / restic verification checks.`
        }
      },
      {
        id: 'PT-106',
        title: 'Local LLM & Voice Assistant Experiments',
        category: 'Learning',
        primaryTag: 'local-ai',
        tags: ['local-ai', 'learning', 'hardware'],
        status: 'idea',
        priority: 0.42,
        manualBoost: 0,
        dueAt: null,
        lexorank: 6000,
        docUrl: 'https://docs.google.com/document/d/demo-local-ai/edit',
        links: [
          { type: 'gdoc', label: 'Local AI Lab Notebook', url: 'https://docs.google.com/document/d/demo-local-ai/edit' }
        ],
        createdAt: daysAgo(120),
        tabs: {
          Summary: `Category: Learning\nTags: #local-ai #learning\nStatus: Exploratory\n\nExplore quantized on-device models for private offline voice capture and home automation.`,
          Milestones: `- [x] Benchmark Whisper.cpp on desktop\n- [ ] Test function-calling latency with small 4B model [30m]\n- [ ] Prototype voice-to-Journal capture [45m]`,
          Log: `2026-03-19: Whisper medium-q5 runs 4x real-time on CPU.`,
          Research: `Check WebGPU / ONNX runtime browser support for zero-install Chrome capture.`
        }
      },
      {
        id: 'PT-107',
        title: 'Sourdough & Fermentation Notes',
        category: 'Personal',
        primaryTag: 'sourdough',
        tags: ['sourdough', 'cooking', 'personal'],
        status: 'idea',
        priority: 0.30,
        manualBoost: 0,
        dueAt: null,
        lexorank: 7000,
        docUrl: 'https://docs.google.com/document/d/demo-sourdough/edit',
        links: [
          { type: 'gdoc', label: 'Baking Formula & Hydration Log', url: 'https://docs.google.com/document/d/demo-sourdough/edit' }
        ],
        createdAt: daysAgo(210),
        tabs: {
          Summary: `Category: Personal\nTags: #sourdough #cooking\nStatus: Dormant / Hobby\n\nDial in a low-effort weekend 75% hydration country loaf + overnight cold proof schedule.`,
          Milestones: `- [x] Revive dried starter culture\n- [x] Test 72% vs 78% hydration\n- [ ] Try 20% freshly milled spelt blend [15m] [@async:480m]`,
          Log: `2026-01-22: 75% hydration with 14h fridge retard had best oven spring.`,
          Research: `Dutch oven preheat 475F for 40 min; 20 min covered + 22 min uncovered.`
        }
      }
    ],

    tasks: [
      // Canada Trip
      {
        id: 'T-1', projectId: 'PT-101', title: 'Book flights & rental minivan', status: 'done',
        activeMin: 30, passiveMin: 0, executionMode: 'focused', dueAt: daysAgo(20).slice(0, 10), lexorank: 1000
      },
      {
        id: 'T-2', projectId: 'PT-101', title: 'Confirm cottage dates with cousins', status: 'done',
        activeMin: 15, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 2000
      },
      {
        id: 'T-3', projectId: 'PT-101', title: 'Renew passports / verify Nexus expiration', status: 'todo',
        activeMin: 15, passiveMin: 0, executionMode: 'focused', dueAt: daysFromNow(5), lexorank: 3000
      },
      {
        id: 'T-4', projectId: 'PT-101', title: 'Buy travel eSIM & download offline maps', status: 'todo',
        activeMin: 10, passiveMin: 0, executionMode: 'parallel_human', dueAt: daysFromNow(12), lexorank: 4000
      },
      {
        id: 'T-5', projectId: 'PT-101', title: 'Pack camping & rain gear', status: 'todo',
        activeMin: 45, passiveMin: 0, executionMode: 'focused', dueAt: daysFromNow(13), lexorank: 5000
      },

      // 3D Enclosure
      {
        id: 'T-6', projectId: 'PT-102', title: 'Cut acrylic side panels', status: 'done',
        activeMin: 40, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 1000
      },
      {
        id: 'T-7', projectId: 'PT-102', title: 'Print corner brackets (PETG)', status: 'done',
        activeMin: 10, passiveMin: 210, executionMode: 'async_trigger', dueAt: null, lexorank: 2000
      },
      {
        id: 'T-8', projectId: 'PT-102', title: 'Start Nevermore fan shroud v2 print', status: 'todo',
        activeMin: 10, passiveMin: 180, executionMode: 'async_trigger', dueAt: daysFromNow(4), lexorank: 3000
      },
      {
        id: 'T-9', projectId: 'PT-102', title: 'Wire 24V buck converter & thermal cutoff', status: 'todo',
        activeMin: 30, passiveMin: 0, executionMode: 'focused', dueAt: daysFromNow(8), lexorank: 4000
      },
      {
        id: 'T-10', projectId: 'PT-102', title: 'Seal enclosure door seams with foam tape', status: 'todo',
        activeMin: 20, passiveMin: 0, executionMode: 'parallel_human', dueAt: daysFromNow(10), lexorank: 5000
      },

      // Work Q3
      {
        id: 'T-11', projectId: 'PT-103', title: 'Draft RFC v1 & circulate', status: 'done',
        activeMin: 90, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 1000
      },
      {
        id: 'T-12', projectId: 'PT-103', title: 'Benchmark sync latency under load', status: 'done',
        activeMin: 45, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 2000
      },
      {
        id: 'T-13', projectId: 'PT-103', title: "Address Sarah's security review comments", status: 'todo',
        activeMin: 25, passiveMin: 0, executionMode: 'focused', dueAt: daysFromNow(2), lexorank: 3000
      },
      {
        id: 'T-14', projectId: 'PT-103', title: 'Update Q3 budget slide before sign-off', status: 'todo',
        activeMin: 15, passiveMin: 0, executionMode: 'focused', dueAt: daysFromNow(1), lexorank: 4000
      },
      {
        id: 'T-15', projectId: 'PT-103', title: 'Kick off staging dry-run deployment pipeline', status: 'todo',
        activeMin: 10, passiveMin: 45, executionMode: 'async_trigger', dueAt: daysFromNow(4), lexorank: 5000
      },

      // Home Storage
      {
        id: 'T-16', projectId: 'PT-104', title: 'Measure mudroom alcove & stud spacing', status: 'done',
        activeMin: 20, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 1000
      },
      {
        id: 'T-17', projectId: 'PT-104', title: 'Order Baltic birch plywood & edge banding', status: 'todo',
        activeMin: 15, passiveMin: 0, executionMode: 'focused', dueAt: daysFromNow(18), lexorank: 2000
      },
      {
        id: 'T-18', projectId: 'PT-104', title: 'Apply poly coat to bench top (cure overnight)', status: 'todo',
        activeMin: 15, passiveMin: 240, executionMode: 'async_trigger', dueAt: daysFromNow(28), lexorank: 3000
      },

      // Photo Backup
      {
        id: 'T-19', projectId: 'PT-105', title: 'Export Google Takeout archive 2016-2024', status: 'done',
        activeMin: 15, passiveMin: 180, executionMode: 'async_trigger', dueAt: null, lexorank: 1000
      },
      {
        id: 'T-20', projectId: 'PT-105', title: 'Run automated photo dedupe pass on NAS', status: 'todo',
        activeMin: 10, passiveMin: 120, executionMode: 'async_trigger', dueAt: null, lexorank: 2000
      },

      // Local AI
      {
        id: 'T-21', projectId: 'PT-106', title: 'Benchmark Whisper.cpp on desktop', status: 'done',
        activeMin: 30, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 1000
      },
      {
        id: 'T-22', projectId: 'PT-106', title: 'Test 4B model function-calling latency', status: 'todo',
        activeMin: 30, passiveMin: 0, executionMode: 'focused', dueAt: null, lexorank: 2000
      },

      // Sourdough
      {
        id: 'T-23', projectId: 'PT-107', title: 'Revive dried starter culture', status: 'done',
        activeMin: 10, passiveMin: 480, executionMode: 'async_trigger', dueAt: null, lexorank: 1000
      },
      {
        id: 'T-24', projectId: 'PT-107', title: 'Mix 20% freshly milled spelt dough + cold proof', status: 'todo',
        activeMin: 15, passiveMin: 480, executionMode: 'async_trigger', dueAt: null, lexorank: 2000
      }
    ],

    // Today's Kids Schedule + Long Events (2026-06-12)
    calendarEvents: [
      {
        id: 'CAL-1',
        title: 'Kids Summer Science Camp',
        category: 'kids',
        startTime: '08:15',
        endTime: '15:30',
        dropoffDri: 'Me',
        pickupDri: 'Unassigned', // Intentionally missing DRI to showcase red alert!
        remindBeforeStartMin: 20,
        remindBeforeEndMin: 20,
        location: 'Community Center North'
      },
      {
        id: 'CAL-2',
        title: 'Q3 Architecture Review (Long Block)',
        category: 'work',
        startTime: '10:00',
        endTime: '12:00',
        dropoffDri: 'Me',
        pickupDri: 'N/A',
        remindBeforeStartMin: 10,
        remindBeforeEndMin: 0,
        location: 'Google Meet'
      },
      {
        id: 'CAL-3',
        title: 'Soccer Practice (Field #4)',
        category: 'kids',
        startTime: '17:00',
        endTime: '18:30',
        dropoffDri: 'Partner',
        pickupDri: 'Me', // Before-END companion reminder scheduled at 18:15!
        remindBeforeStartMin: 15,
        remindBeforeEndMin: 15,
        location: 'Westside Park'
      }
    ],

    // Quick Nags (non-project reminders)
    nags: [
      { id: 'NAG-1', title: 'Send Thank-You (TY) note to Aunt Pat for birthday gift', done: false, createdAt: daysAgo(4) },
      { id: 'NAG-2', title: 'Reply to school summer forms permission slip', done: false, createdAt: daysAgo(2) }
    ],

    // Pantry / Recurring Consumables
    pantryItems: [
      { id: 'PAN-1', name: 'Milk', category: 'Dairy', state: 'LOW', lastBoughtAt: daysAgo(6), medianCycleDays: 6 },
      { id: 'PAN-2', name: 'Yogurt', category: 'Dairy', state: 'LOW', lastBoughtAt: daysAgo(8), medianCycleDays: 7 },
      { id: 'PAN-3', name: 'Bread', category: 'Bakery', state: 'STOCKED', lastBoughtAt: daysAgo(5), medianCycleDays: 5 }, // Auto-predicted amber!
      { id: 'PAN-4', name: 'Coffee Beans', category: 'Pantry', state: 'STOCKED', lastBoughtAt: daysAgo(12), medianCycleDays: 14 }, // 85% -> amber!
      { id: 'PAN-5', name: 'Eggs', category: 'Dairy', state: 'STOCKED', lastBoughtAt: daysAgo(4), medianCycleDays: 9 },
      { id: 'PAN-6', name: 'Apples', category: 'Produce', state: 'STOCKED', lastBoughtAt: daysAgo(3), medianCycleDays: 7 },
      { id: 'PAN-7', name: 'Dishwasher Pods', category: 'Household', state: 'STOCKED', lastBoughtAt: daysAgo(22), medianCycleDays: 35 }
    ],

    // Periodic Tasks with Ambient Lead-Window Awareness (Calendar-Anchored & Completion-Anchored)
    periodicTasks: [
      { id: 'PER-1', title: 'Take out Garbage & Recycling', recurMode: 'weekly_day', dayOfWeek: 5, cadenceDays: 7, leadWindowDays: 1, nextDueAt: daysFromNow(0), lastCompletedAt: daysAgo(7) },
      { id: 'PER-2', title: 'Check Credit Card Statement & Subscriptions', recurMode: 'monthly_day', dayOfMonth: 14, cadenceDays: 30, leadWindowDays: 5, nextDueAt: daysFromNow(2), lastCompletedAt: daysAgo(28) },
      { id: 'PER-3', title: 'Pay Electric & Water Utility Bills', recurMode: 'monthly_day', dayOfMonth: 17, cadenceDays: 30, leadWindowDays: 7, nextDueAt: daysFromNow(5), lastCompletedAt: daysAgo(25) },
      { id: 'PER-4', title: 'Replace Furnace / HVAC Air Filter', recurMode: 'after_completion', cadenceDays: 90, leadWindowDays: 14, nextDueAt: daysFromNow(9), lastCompletedAt: daysAgo(81) },
      { id: 'PER-5', title: 'Verify Offsite NAS Backup Health', recurMode: 'after_completion', cadenceDays: 30, leadWindowDays: 5, nextDueAt: daysFromNow(16), lastCompletedAt: daysAgo(14) }
    ],

    // Multi-Inbox Flagged Emails (GTD)
    flaggedEmails: [
      { id: 'EM-1', account: 'Work', from: 'Sarah Lin', subject: 'Q3 budget signoff needed before Tuesday', receivedAt: daysAgo(3), url: 'https://mail.google.com/mail/u/1/#starred', done: false },
      { id: 'EM-2', account: 'Personal', from: 'Oakridge Dental', subject: 'Confirm kids summer cleaning reschedule', receivedAt: daysAgo(5), url: 'https://mail.google.com/mail/u/0/#starred', done: false },
      { id: 'EM-3', account: 'Personal', from: 'Summer Camp Admin', subject: 'Allergy & pickup authorization form', receivedAt: daysAgo(1), url: 'https://mail.google.com/mail/u/0/#starred', done: false },
      { id: 'EM-4', account: 'Work', from: 'Vendor Ops', subject: 'Updated API quota tier proposal', receivedAt: daysAgo(2), url: 'https://mail.google.com/mail/u/1/#starred', done: false }
    ],

    // Friends Check-In (Oldest First)
    friends: [
      { id: 'FR-1', name: 'Alex M.', email: 'alex@example.com', targetCadenceDays: 60, lastContactedAt: daysAgo(84), note: 'Ask about his new sailboat refit' },
      { id: 'FR-2', name: 'Sam K.', email: 'sam@example.com', targetCadenceDays: 45, lastContactedAt: daysAgo(61), note: 'Grab coffee next time downtown' },
      { id: 'FR-3', name: 'Priya R.', email: 'priya@example.com', targetCadenceDays: 60, lastContactedAt: daysAgo(42), note: 'Share sourdough recipe & catch up' },
      { id: 'FR-4', name: 'Jordan T.', email: 'jordan@example.com', targetCadenceDays: 30, lastContactedAt: daysAgo(19), note: 'Kids playdate weekend' }
    ],

    // Append-only Completions Log (progress + grocery history)
    completionsLog: [
      { id: 'CMP-1', itemId: 'PAN-1', itemTitle: 'Milk', category: 'Pantry', completedAt: daysAgo(6), source: 'gtasks' },
      { id: 'CMP-2', itemId: 'PAN-1', itemTitle: 'Milk', category: 'Pantry', completedAt: daysAgo(12), source: 'app' },
      { id: 'CMP-3', itemId: 'PAN-2', itemTitle: 'Yogurt', category: 'Pantry', completedAt: daysAgo(8), source: 'gtasks' },
      { id: 'CMP-4', itemId: 'T-7', itemTitle: 'Print corner brackets (PETG)', projectId: 'PT-102', category: 'Task', completedAt: daysAgo(3), source: 'app' },
      { id: 'CMP-5', itemId: 'T-12', itemTitle: 'Benchmark sync latency under load', projectId: 'PT-103', category: 'Task', completedAt: daysAgo(1), source: 'gdoc' }
    ],

    // Weighted Change Log (drives Size-Weighted Average Age of Changes)
    changeLog: [
      // Work Q3: lots of substantive recent edits -> low weighted age!
      { id: 'CH-1', projectId: 'PT-103', timestamp: daysAgo(1), changeWeight: 4.8, summary: 'RFC latency charts & security notes (+1,420 chars)' },
      { id: 'CH-2', projectId: 'PT-103', timestamp: daysAgo(3), changeWeight: 3.6, summary: 'Updated Milestones & rollout plan (+810 chars)' },
      // 3D Enclosure: active this week
      { id: 'CH-3', projectId: 'PT-102', timestamp: daysAgo(1), changeWeight: 2.9, summary: 'Updated fan shroud clearance notes (+440 chars)' },
      { id: 'CH-4', projectId: 'PT-102', timestamp: daysAgo(4), changeWeight: 3.4, summary: 'Added carbon filter research & BOM (+720 chars)' },
      // Canada Trip: medium recent edits
      { id: 'CH-5', projectId: 'PT-101', timestamp: daysAgo(2), changeWeight: 2.2, summary: 'Ferry booking confirmation in Log (+260 chars)' },
      { id: 'CH-6', projectId: 'PT-101', timestamp: daysAgo(12), changeWeight: 4.1, summary: 'Built itinerary & packing checklist (+1,100 chars)' },
      // Home Storage: big edit 19d ago + tiny typo fix today -> demonstrates size-weighted average age!
      { id: 'CH-7', projectId: 'PT-104', timestamp: daysAgo(19), changeWeight: 4.5, summary: 'Alcove measurements & hardware spec (+1,200 chars)' },
      { id: 'CH-8', projectId: 'PT-104', timestamp: daysAgo(0.2), changeWeight: 0.25, summary: 'Fixed typo in title (+6 chars)' },
      // Photo Backup: older
      { id: 'CH-9', projectId: 'PT-105', timestamp: daysAgo(61), changeWeight: 3.9, summary: 'Takeout download inventory (+950 chars)' },
      // Local AI: dormant 85d
      { id: 'CH-10', projectId: 'PT-106', timestamp: daysAgo(85), changeWeight: 3.2, summary: 'Whisper.cpp benchmark table (+680 chars)' },
      // Sourdough: dormant 141d
      { id: 'CH-11', projectId: 'PT-107', timestamp: daysAgo(141), changeWeight: 2.8, summary: '75% hydration formula notes (+510 chars)' }
    ],

    // Attention Telemetry Log (clicks & dwell time)
    attentionLog: [
      { id: 'AT-1', projectId: 'PT-102', openedAt: daysAgo(0.5), dwellSec: 180 },
      { id: 'AT-2', projectId: 'PT-102', openedAt: daysAgo(2), dwellSec: 240 },
      { id: 'AT-3', projectId: 'PT-102', openedAt: daysAgo(4), dwellSec: 120 },
      { id: 'AT-4', projectId: 'PT-103', openedAt: daysAgo(1), dwellSec: 300 },
      { id: 'AT-5', projectId: 'PT-103', openedAt: daysAgo(2), dwellSec: 200 },
      { id: 'AT-6', projectId: 'PT-101', openedAt: daysAgo(1.5), dwellSec: 150 },
      { id: 'AT-7', projectId: 'PT-104', openedAt: daysAgo(15), dwellSec: 90 }
    ],

    // Active running parallel / async_trigger timers (e.g. 3D print!)
    activeTimers: [
      {
        id: 'TMR-1',
        taskId: 'T-8',
        projectId: 'PT-102',
        label: '3D Print: Fan Shroud v2',
        startedAtMs: Date.now() - 32 * 60000,
        durationMin: 180
      }
    ],

    // Chronological Journal_Inbox.gdoc (ready to test the Scraper/Router!)
    journalText: `### 2026.06.12

Need to check if we have a spare Canadian tire pressure gauge before driving north #canada-trip

## Q3 Sync Quota Trade-offs #work-q3 #research
- Google Sheets batchUpdate supports up to 100 ranges per call
- Moving Doc diffs to per-tab snapshots eliminates Drive Revisions API size gaps
- Ask Sarah about service account vs OAuth PKCE for team rollout

Order extra M3 brass heat-set inserts for fan shroud mounting #3d-enclosure

## Backyard Greenhouse Auto-Watering Idea #greenhouse
- Soil moisture sensor (capacitive, not resistive — avoids corrosion)
- Solar trickle charger + 12V solenoid valve on rain barrel
- Could tie alerts into ProjTodo periodic reminders

Random loose thought: look into noise-canceling headphones before the fall flights`,

    journalArchive: '',
    routedBlocks: [],

    // Incubator Idea Bins (coalescing thoughts before promoting to full 4-tab Project Doc)
    ideaBins: [
      {
        id: 'bin_seed_1',
        tag: 'greenhouse',
        suggestedCategory: 'Home',
        snippets: [
          {
            id: 'snip_1',
            text: 'Check south fence sun exposure hours in July for small cedar cold-frame.',
            capturedAt: daysAgo(11)
          }
        ]
      }
    ],

    undoStack: [],
    undoBatches: []
  };
}
