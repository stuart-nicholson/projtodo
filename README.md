# ProjTodo Prototype (Chrome & Android PWA + Google Workspace COTS Workers)

A zero-build, local-first prototype of the **Docs-First Project Portfolio & Daily Command Center** architecture.

## Quick Start (Zero Build Step)

Run locally with Python (already installed on this machine):

```powershell
python -m http.server 8080
```

Then open **http://localhost:8080** in Chrome (or install it as a PWA on Chrome / Android).

## What You Can Test Right Now

1. **Today Command Center (`2026.06.12` Demo Scenario):**
   - **Kids Schedule & Missing-DRI Alert:** Click the red `⚠ UNASSIGNED` Pickup button on *Kids Summer Science Camp* to claim it and watch the companion **before-end pickup alarm** appear automatically.
   - **1-Tap Pantry / Low Groceries:** Tap any stocked chip (`Bread`, `Coffee Beans`, `Eggs`) to flag it **LOW** onto the Shopping List; tap a **LOW** chip (`Milk`, `Yogurt`) to mark it **Bought**, log to `Completions_Log`, and recalculate its replenishment cycle.
   - **Periodic Ambient Awareness:** See `Garbage`, `Check CC`, and `Pay Electric Bill` inside their continuous lead-window ramp before they become urgent alarms.
   - **Multi-Inbox GTD Emails & Oldest-First Friends Check-In:** Filter Work vs. Personal flagged threads and log friend check-ins.
   - **Short Time Pockets & Parallel Async Kick-Offs:** Filter steps `≤ 10m`, `≤ 15m`, `≤ 30m`, or `⚡ Parallel / Async` and start a live background countdown timer (e.g., 3D print) pinned in the top bar.

2. **Interactive Portfolio Treemap & Waffle Grid:**
   - Switch between **Squarified Treemap** and **Equal Waffle Grid**.
   - Dynamically **Color By** Category, Tag, Due Date Urgency, `% Complete`, Priority, Touch Frequency (30d / 1y), or Size-Weighted Recency.
   - Dynamically **Size By** Bubble Score, **Neglect / Staleness** (surfaces dormant inspirations!), Doc Depth, or Effort.
   - Filter by Category, Tag, or Window; click any rectangle to open its **4-Tab Project Doc Workbench** (`Ctrl+Click` to launch the Google Doc URL directly).

3. **Projects List, Semantic Zoom, Drag-and-Drop & Keyboard Shortcuts:**
   - Switch Bubble-Up presets (*Balanced*, *Deadline Crunch*, *Active Momentum*, *High Attention*, *Manual Focus Stack*).
   - Zoom across 4 semantic levels using `[` and `]` (or the toolbar chips).
   - Drag `⋮⋮` or press **`Alt+Shift+↑` / `Alt+Shift+↓`** to adjust priority.

4. **4-Tab Project Doc Workbench & Live Snapshot Diffing:**
   - Edit `Summary`, `Milestones`, `Log`, or `Research` tabs and click **Save Tab & Compute Snapshot Diff** to see exact character delta and size-normalized recency weight update live.

5. **Chronological Journal Doc Scraper & Idea Bins:**
   - Open **Journal & Bins**, inspect `Journal_Inbox.gdoc`, choose **Stamp & Link** or **Move to Archive**, and click **Scrape & Route Journal**.
   - Watch tagged paragraphs & `## Heading` sections route idempotently into target Project Doc tabs (`Log` / `Research`) while unknown `#greenhouse` thoughts coalesce into an **Incubator Idea Bin** you can promote into a cloned 4-Tab Project Doc with one click.

6. **Quick Capture & 1-Hour Coalesced Undo Time Machine:**
   - Press **`N`** or **`Alt+Shift+Space`** anywhere to jot down a thought with inline micro-syntax (`Print lid #3d-enclosure 10m @async:180m`, `low oats`, `/new Solar Shed #home`).
   - Press **`Ctrl+Z`** for instant undo, or open **History** in the top bar to inspect and roll back 1-hour coalesced change batches.

## Connecting to Your Google Account (Path A — ~5 Minutes, Zero GCP Console)

1. In Google Drive, create a folder `ProjTodo` and a blank Google Sheet inside it named `ProjTodo_Master`.
2. Open **Extensions → Apps Script**, replace the default code with [`apps-script/Code.gs`](./apps-script/Code.gs), and save.
3. Choose **`bootstrapWorkspace`** in the toolbar dropdown and click **Run** (approve Google Drive, Docs, Sheets & Calendar permissions).
   - This automatically creates all **12 Sheet tabs**, `Projects/`, `_Templates/`, `.snapshots/`, `Project_Template`, `Journal_Inbox`, and a 44-character **`SYNC_TOKEN`** (printed in the Execution Log).
4. Open the created `Project_Template` Google Doc once and add **4 native Google Docs tabs** named: `Summary`, `Milestones`, `Log`, `Research`.
5. Click **Deploy → New deployment → Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(all requests are authenticated against your secret `SYNC_TOKEN`)*
   - Copy the Web App URL (ending in `/exec`).
6. Run **`installTriggers`** once from the Apps Script toolbar to enable 10-minute background Doc scraping, Journal routing, and Kids Calendar companion before-end reminders.
7. *(Phase 4 — Bidirectional Google Tasks for Groceries & Project Checklists)*: In the Apps Script editor left sidebar, click **Services (+) → Google Tasks API → Add**, then redeploy (**Deploy → Manage deployments → Edit → Version: New version**). Now `LOW` Pantry items sync two-way with **`ProjTodo Groceries`** in Google Tasks (and Google Assistant voice add!).
8. Open ProjTodo → **☁ COTS Sync**, paste your Web App URL + `SYNC_TOKEN`, click **Save Connection**, then **1. Test Connection (Ping)**!
   - Click **↑ Push Local State → Google Sheets** to seed your live Sheet (uses multi-device **Row-Level LWW Merge + Additive Logs**), **↓ Pull from Google** to load live Docs/Calendar, **☑ Sync Google Tasks (Groceries)** for two-way shopping lists, or **📱 Phone QR Setup** to pair your Android phone in one scan.
9. *(Optional — Multi-Inbox GTD Emails)*: Deploy [`apps-script/GmailCollector.gs`](./apps-script/GmailCollector.gs) in each Gmail account (Personal, Work) sharing Editor access to `ProjTodo_Master` and run `installCollectorTrigger()`.
10. *(Optional — Install on Android)*: Push this static folder to GitHub Pages or drop it on Netlify Drop (HTTPS), scan the QR code from **☁ COTS Sync → 📱 My Phone QR**, and tap **⋮ → Install app**.

## Multi-User Shared Projects (Federated Hubs — Option A)

1. Keep your private projects, `Journal_Inbox`, Gmail GTD, Friends, and personal priority ordering (`User_Project_Prefs`) in your **Personal Hub**.
2. To share projects with family or teammates, create a second Google Sheet (e.g., `Family_ProjTodo`) inside a shared Google Drive folder, paste [`apps-script/Code.gs`](./apps-script/Code.gs), run `bootstrapWorkspace()`, and deploy it as a Web App.
3. In ProjTodo → **☁ COTS Sync → 👥 Shared Hubs**, click **`+ Connect Shared Hub`** to attach it.
4. Click **`📱 Invite QR`** on that Shared Hub to mint a dedicated, revocable collaborator token (`TOKENS_MAP`) and display a `#join=` QR code — scanning it adds *only* that Shared Hub to your collaborator's phone without exposing your Personal Hub.
5. Every concurrent write is serialized with Apps Script `LockService`, shared `Log` entries support concurrency-safe append-only notes, drag-and-drop order on shared projects saves privately to each user's `User_Project_Prefs`, and Kids Calendar pickup alarms match your configured Display Name (`MY_DRI_NAME`).

> **Security Note:** Never commit your Web App URL or `SYNC_TOKEN` to a git repository—enter them only inside the browser's **COTS Sync** tab (persisted locally in IndexedDB).
