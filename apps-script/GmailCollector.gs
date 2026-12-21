/**
 * ProjTodo — Multi-Inbox GTD Flagged Email & Friend Contact Collector (GmailCollector.gs) — Phase 4
 *
 * Deploy one standalone copy at https://script.google.com inside EACH Gmail account
 * (e.g., Personal, Work) sharing Editor access to your central ProjTodo_Master Google Sheet.
 *
 * SETUP:
 *  1. Paste your Master Sheet ID and set ACCOUNT_LABEL ('Personal' or 'Work').
 *  2. Run `syncFlaggedEmailsAndFriends` once to grant Gmail + Sheets permissions.
 *  3. Run `installCollectorTrigger` once to schedule automatic 10-minute updates.
 */

const COLLECTOR_CONFIG = {
  MASTER_SHEET_ID: 'REPLACE_WITH_MASTER_SHEET_ID',
  ACCOUNT_LABEL: 'Personal', // Change to 'Work' in your work account copy
  GTD_QUERY: 'is:starred OR label:GTD-Action',
  MAX_THREADS: 25
};

function installCollectorTrigger() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncFlaggedEmailsAndFriends').timeBased().everyMinutes(10).create();
  Logger.log('Installed 10-minute Gmail collector trigger for ' + COLLECTOR_CONFIG.ACCOUNT_LABEL);
}

function syncFlaggedEmailsAndFriends() {
  const ss = SpreadsheetApp.openById(COLLECTOR_CONFIG.MASTER_SHEET_ID);
  const emailSheet = ss.getSheetByName('Flagged_Emails');
  const friendsSheet = ss.getSheetByName('Friends');
  const myEmail = Session.getActiveUser().getEmail();
  const nowIso = new Date().toISOString();

  // 1. Collect starred / GTD-labeled threads, preserving other accounts & previously cleared state
  const existingData = emailSheet.getDataRange().getValues();
  const headers = ['id', 'account', 'from', 'subject', 'receivedAt', 'url', 'done', 'updatedAt'];
  const prevById = {};
  const keptRows = [headers];

  for (let r = 1; r < existingData.length; r++) {
    const row = existingData[r];
    if (!row[0]) continue;
    prevById[String(row[0])] = row;
    if (String(row[1]) !== COLLECTOR_CONFIG.ACCOUNT_LABEL) {
      keptRows.push([
        row[0], row[1], row[2], row[3], row[4], row[5],
        Boolean(row[6] === true || String(row[6]).toLowerCase() === 'true'),
        row[7] || nowIso
      ]);
    }
  }

  const threads = GmailApp.search(COLLECTOR_CONFIG.GTD_QUERY, 0, COLLECTOR_CONFIG.MAX_THREADS);
  threads.forEach((th) => {
    const tid = th.getId();
    const msg = th.getMessages()[th.getMessageCount() - 1];
    const lastMsgIso = th.getLastMessageDate().toISOString();
    const prev = prevById[tid];
    // Keep `done = true` if cleared in ProjTodo AFTER the thread's latest email
    const prevDone = prev && (prev[6] === true || String(prev[6]).toLowerCase() === 'true');
    const prevUpdIso = prev && prev[7] ? String(prev[7]) : '';
    const stayDone = Boolean(prevDone && prevUpdIso && prevUpdIso > lastMsgIso);

    keptRows.push([
      tid,
      COLLECTOR_CONFIG.ACCOUNT_LABEL,
      msg.getFrom(),
      th.getFirstMessageSubject(),
      lastMsgIso,
      'https://mail.google.com/mail/u/?authuser=' + encodeURIComponent(myEmail) + '#all/' + tid,
      stayDone,
      stayDone ? prevUpdIso : nowIso
    ]);
  });

  emailSheet.clearContents();
  emailSheet.getRange(1, 1, keptRows.length, headers.length).setValues(keptRows);
  emailSheet.setFrozenRows(1);

  // 2. Auto-detect recent sent emails to Friends list to update `lastContactedAt` + `updatedAt`
  if (friendsSheet && friendsSheet.getLastRow() >= 2) {
    const fData = friendsSheet.getDataRange().getValues();
    const fHeaders = fData[0].map(String);
    const emailCol = fHeaders.indexOf('email');
    const lastCol = fHeaders.indexOf('lastContactedAt');
    const updCol = fHeaders.indexOf('updatedAt');
    const delCol = fHeaders.indexOf('deletedAt');

    if (emailCol >= 0 && lastCol >= 0) {
      for (let r = 1; r < fData.length; r++) {
        if (delCol >= 0 && fData[r][delCol]) continue;
        const friendEmail = String(fData[r][emailCol] || '').trim();
        if (!friendEmail) continue;
        const sent = GmailApp.search('in:sent to:' + friendEmail + ' newer_than:21d', 0, 1);
        if (sent.length > 0) {
          const lastSentIso = sent[0].getLastMessageDate().toISOString();
          if (!fData[r][lastCol] || lastSentIso > String(fData[r][lastCol])) {
            friendsSheet.getRange(r + 1, lastCol + 1).setValue(lastSentIso);
            if (updCol >= 0) friendsSheet.getRange(r + 1, updCol + 1).setValue(nowIso);
          }
        }
      }
    }
  }
}
