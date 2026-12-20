/**
 * ProjTodo — Multi-Inbox GTD Flagged Email & Friend Contact Collector (GmailCollector.gs)
 *
 * Deploy one standalone copy inside EACH Gmail account (Personal, Work, etc.)
 * and share write access to your central ProjTodo_Master.gsheet.
 * Keeps corporate/personal OAuth completely isolated while feeding one unified Today GTD view!
 */

const COLLECTOR_CONFIG = {
  MASTER_SHEET_ID: 'REPLACE_WITH_MASTER_SHEET_ID',
  ACCOUNT_LABEL: 'Personal', // Change to 'Work' in your work account copy
  GTD_QUERY: 'is:starred OR label:GTD-Action',
  MAX_THREADS: 25
};

function syncFlaggedEmailsAndFriends() {
  const ss = SpreadsheetApp.openById(COLLECTOR_CONFIG.MASTER_SHEET_ID);
  const emailSheet = ss.getSheetByName('Flagged_Emails');
  const friendsSheet = ss.getSheetByName('Friends');
  const myEmail = Session.getActiveUser().getEmail();

  // 1. Collect starred / GTD-labeled threads
  const threads = GmailApp.search(COLLECTOR_CONFIG.GTD_QUERY, 0, COLLECTOR_CONFIG.MAX_THREADS);
  const existingRows = emailSheet.getDataRange().getValues();
  const keptRows = [existingRows[0]]; // header

  // Keep rows belonging to OTHER accounts intact
  for (let r = 1; r < existingRows.length; r++) {
    if (existingRows[r][1] !== COLLECTOR_CONFIG.ACCOUNT_LABEL) {
      keptRows.push(existingRows[r]);
    }
  }

  threads.forEach((th) => {
    const msg = th.getMessages()[th.getMessageCount() - 1];
    keptRows.push([
      th.getId(),
      COLLECTOR_CONFIG.ACCOUNT_LABEL,
      msg.getFrom(),
      th.getFirstMessageSubject(),
      th.getLastMessageDate().toISOString(),
      `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(myEmail)}#all/${th.getId()}`,
      false
    ]);
  });

  emailSheet.clearContents();
  emailSheet.getRange(1, 1, keptRows.length, keptRows[0].length).setValues(keptRows);

  // 2. Auto-detect recent sent emails to Friends list to update `last_contacted_at`
  if (friendsSheet) {
    const fData = friendsSheet.getDataRange().getValues();
    for (let r = 1; r < fData.length; r++) {
      const friendEmail = fData[r][2]; // email column
      if (!friendEmail) continue;
      const sent = GmailApp.search(`in:sent to:${friendEmail} newer_than:14d`, 0, 1);
      if (sent.length > 0) {
        const lastSentIso = sent[0].getLastMessageDate().toISOString();
        if (!fData[r][4] || lastSentIso > String(fData[r][4])) {
          friendsSheet.getRange(r + 1, 5).setValue(lastSentIso);
        }
      }
    }
  }
}
