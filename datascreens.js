// Gym Log: the Backup and restore screen, the Garmin import screen and the Sign in screen (the account box). Moved out of app.js (step 120).
// Their own state (the Garmin rows, the account steps, the one-time message) lives here. What they need from the rest of the app comes in once with
// initData({ app, db, sets, go, goBack, render, saveDb, curGym, curPerson, gymsView, wholeStore, screen, getLastSync }); db, sets, screen and
// getLastSync are functions because they change all the time.
import { KEY, load, save } from "./storage.js";
import { makeBackup, backupFileName, parseBackup, fileKind, dataSummary, describeData, backupAge } from "./backup.js";
import { exportMachines, importMachines } from "./store.js";
import { emptySync } from "./sync.js";
import { SYNC } from "./config.js";
import { describeSync } from "./syncglue.js";
import { makeAuth, loadClient } from "./auth.js";
import { readFile } from "./garminfile.js";
import { dedupe, matchActivities, importActivities, importDays, garminStatus, describe, accepted, defaultChoice, nextChoice, canChange, CHOICE_LABEL } from "./garmin.js";
import { saveGym } from "./gymscreens.js";
import { $, esc, box, muted, subHead, wire, sendFile, blocks, ask, tell } from "./ui.js";

const H = {};
export const initData = (h) => Object.assign(H, h);

let backupMsg = "";        // a short message shown once on the Backup screen

// ---------- Backup and restore ----------
// Sends a file, then shows the message for how it went (nothing if the person cancelled).
async function shareFile(kind, text, sentMsg, downloadedMsg, isBackup) {
  const result = await sendFile(backupFileName(kind), text);
  if (result !== "cancelled") {
    if (isBackup) save(KEY.lastBackup, new Date().toISOString());
    backupMsg = result === "shared" ? sentMsg : downloadedMsg;
  }
  H.render();
}

// Reads a chosen file: a machines file adds machines, a full backup replaces what is on the phone.
async function importFile(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch { backupMsg = "That file could not be read."; return H.render(); }

  const kind = fileKind(text);
  if (kind === "machines") {
    const r = importMachines(H.gymsView(), H.curGym(), text);
    if (r.error) backupMsg = r.error;
    else {
      saveGym(H.curGym(), r.store.gyms[H.curGym()]);   // the import only changes this gym's equipment
      backupMsg = "Added " + r.count + (r.count === 1 ? " machine" : " machines") + " from the file. Your own weights and notes were not changed.";
    }
  } else if (kind === "backup") {
    const r = parseBackup(text);
    if (r.error) backupMsg = r.error;
    else if (!await ask(
      "Restore this backup?\n\nIn the file: " + describeData(dataSummary(r.backup.store, r.backup.sets)) +
      "\nOn this phone now: " + describeData(dataSummary(H.wholeStore(), H.sets())) +
      "\n\nThis replaces what is on this phone.",
      "Restore", { danger: true }
    )) backupMsg = "Restore cancelled.";
    else {
      const v4 = r.backup.db;   // the saved tables as they were, with Garmin rows and the golf and walk workouts
      if (!v4) backupMsg = "That backup could not be restored. Nothing was changed.";
      else {
        save(KEY.beforeRestore, { at: new Date().toISOString(), store: H.db() });   // a safety copy of everything, in case of a mistake
        H.saveDb(v4);
        save(KEY.sync, emptySync());   // a restored copy is sent as new data; it never deletes anything online
        await tell("Backup restored. The app will now reload.");
        location.reload();
        return;
      }
    }
  } else {
    backupMsg = "That is not a Gym Log file.";
  }
  H.render();
}


// ---------- Garmin import (step 80) ----------
// The chosen file is matched to the logged workouts and shown as a list; nothing is saved until "Save". gar.rows: { p, choice }.
let gar = { rows: [], dropped: 0, days: [] };

async function chooseGarmin(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = "";
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch { backupMsg = "That file could not be read."; return H.render(); }
  const r = readFile(text);
  if (r.error) { backupMsg = r.error; return H.render(); }
  const { kept, dropped } = dedupe(r.activities);
  if (!kept.length && !r.days.length) { backupMsg = "That Garmin file has no activities."; return H.render(); }
  const proposals = matchActivities(kept, H.db(), H.curPerson()).sort((a, b) => (a.act.start < b.act.start ? 1 : -1));
  gar = { rows: proposals.map((p) => ({ p, choice: defaultChoice(p) })), dropped: dropped.length + r.rejected, days: r.days };
  H.go("garmin");
}

export function renderGarmin() {
  const L = blocks();
  const todo = gar.rows.filter((r) => r.p.status !== "have");
  const saving = accepted(gar.rows).length;
  const nDays = gar.days.length;
  const dayText = nDays + (nDays === 1 ? " day" : " days");
  const look = (r) => {
    const d = describe(r.p, H.db());
    return "<b>" + esc(d.title) + "</b><small>" + esc(d.detail) + "</small><small>" +
      (canChange(r.p) ? "Tap to change: " : "") + "<b>" + CHOICE_LABEL[r.choice] + "</b></small>";
  };
  H.app.innerHTML =
    subHead("Garmin activities", "Back without saving") +
    muted(gar.rows.length + " in the file. " + (gar.rows.length - todo.length) + " already saved." + (nDays ? " Also " + dayText + " of daily totals (steps, floors, heart rate...)." : "") +
      (gar.dropped ? " " + gar.dropped + " repeated or unreadable left out." : "") + " Nothing is saved until you tap Save.", "small") +
    L.items("garRows", todo.map((r) => [look(r), () => { if (canChange(r.p)) { r.choice = nextChoice(r.p, r.choice); H.render(); } }])) +
    '<button class="primary" id="garSave"' + (saving || nDays ? "" : " disabled") + ">Save " + saving + (saving === 1 ? " activity" : " activities") + (nDays ? " and " + dayText : "") + "</button>";
  L.bind();
  wire({
    back: H.goBack,
    garSave: () => {
      const n = saving;
      const upd = accepted(gar.rows).filter((p) => p.status === "update").length;
      const withDays = importDays(importActivities(H.db(), H.curPerson(), accepted(gar.rows)), H.curPerson(), gar.days);
      H.saveDb(withDays.db);
      const dn = withDays.added + withDays.changed;
      gar = { rows: [], dropped: 0, days: [] };
      save(KEY.lastGarmin, new Date().toISOString());
      backupMsg = "Saved " + n + (n === 1 ? " Garmin activity" : " Garmin activities") + (dn ? " and " + dn + (dn === 1 ? " day" : " days") + " of daily totals" : "") + (upd ? " (" + upd + " already saved, with new details added)." : ".") + " Your own workout times, distances and watts were not changed.";
      H.go("backup");
    },
  });
}

export function renderBackup() {
  const age = backupAge(load(KEY.lastBackup, null));
  H.app.innerHTML =
    subHead("Backup &amp; restore") +
    (backupMsg ? '<div class="note">' + esc(backupMsg) + "</div>" : "") +
    box("Back up everything",
      muted("On this phone now: " + esc(describeData(dataSummary(H.wholeStore(), H.sets()))) + ".") +
      muted("Last backup: " + age.text + (age.stale ? " (a new backup is due)" : "")) +
      muted("Saves your machines, settings and logged sets to one file. Keep it somewhere safe, such as Files, iCloud Drive or an email to yourself.", "small") +
      '<button class="primary" id="backupNow">Back up now</button>') +
    box("Share machines",
      muted("Machine names and stacks only, with no weights or notes. Family can import this file and then set their own weights.", "small") +
      '<button class="secondary" id="shareMachines">Share machines file</button>') +
    box("Import Garmin file",
      garminStatus(H.db(), H.curPerson(), load(KEY.lastGarmin, null)).map((l) => muted(esc(l))).join("") +
      muted("Heart-rate data from your watch: the file made on your laptop (gym-log-garmin-....json). You check every activity before anything is saved.", "small") +
      '<button class="secondary" id="garminBtn">Choose a Garmin file</button>' +
      '<input type="file" id="garminFile" accept=".json,application/json" class="hide">') +
    box("Import a file",
      muted("A machines file adds machines and leaves your own settings alone. A full backup replaces what is on this phone.", "small") +
      '<button class="secondary" id="importBtn">Choose a file</button>' +
      '<input type="file" id="importFile" accept=".json,application/json" class="hide">');
  backupMsg = "";

  wire({
    back: H.goBack,
    backupNow: () => shareFile("backup", JSON.stringify(makeBackup({ db: H.db() }), null, 2),
      "Backup sent. Check that you saved it somewhere safe.", "Backup downloaded.", true),
    shareMachines: () => shareFile("machines", exportMachines(H.gymsView(), H.curGym()), "Machines file sent.", "Machines file downloaded."),
    importBtn: () => $("importFile").click(),
    garminBtn: () => $("garminFile").click(),
  });
  $("importFile").onchange = importFile;
  $("garminFile").onchange = chooseGarmin;
}

// The account box has its own screen, linked from Settings.
export function renderSignin() {
  H.app.innerHTML = subHead("Sign in") + accountBox();
  wire({ back: H.goBack });
  wireAccount();
}

// ---------- Account (steps 30b-1 and 30b-2) ----------
// First sign-in with the one-time password the owner made, then a passkey (Face ID or PIN). Hidden until config.js has the project address and key, so the app looks the same as before.
// acct.step: "start" (not looked yet), "out" (signed out), "in" (signed in).
export const acct = { step: "start", email: "", personId: null, msg: "", busy: false, passkeys: null, viaPasskey: false };
let authApi = null;
export const haveAccount = () => !!(SYNC.url && SYNC.key);
export async function getAuth() {
  authApi ??= makeAuth({ client: await loadClient({ url: SYNC.url, key: SYNC.key }) });
  return authApi;
}
function accountBox() {
  if (!haveAccount()) return "";
  const note = acct.msg ? '<div class="note">' + esc(acct.msg) + "</div>" : "";
  let inner;
  if (acct.step === "start") inner = muted("Checking&hellip;");
  else if (acct.step === "in")
    inner = muted("Signed in as " + esc(acct.email) + (acct.personId ? " (" + esc(acct.personId) + ")" : "") + ".") +
      (acct.passkeys > 0 ? muted("Passkeys on this account: " + acct.passkeys + ".", "small") :
        muted("Add a passkey so next time you only need Face ID or your PIN.", "small") + '<button class="primary" id="acctAdd"' + (acct.busy ? " disabled" : "") + ">Add a passkey</button>") +
      (acct.viaPasskey && acct.passkeys > 0 ?
        muted("Your passkey worked. You can now replace the one-time password with a random one nobody knows.", "small") + '<button class="secondary" id="acctRetire"' + (acct.busy ? " disabled" : "") + ">Retire one-time password</button>" : "") +
      '<button class="secondary" id="acctOut">Sign out</button>';
  else
    inner = '<button class="primary" id="acctPk"' + (acct.busy ? " disabled" : "") + ">Sign in with passkey</button>" +
      muted("First time here? Type your email and the one-time password you were given. Only invited people can sign in.", "small") +
      '<input id="acctEmail" type="email" autocomplete="username" inputmode="email" placeholder="Email address" value="' + esc(acct.email) + '">' +
      '<input id="acctPass" type="password" autocomplete="current-password" placeholder="One-time password">' +
      '<button class="primary" id="acctIn"' + (acct.busy ? " disabled" : "") + ">Sign in</button>";
  return box("Account (online)", note + inner + describeSync({ enabled: SYNC.enabled, info: H.getLastSync() }).map((l) => muted(esc(l), "small")).join(""));
}
function wireAccount() {
  if (!haveAccount()) return;
  const redo = () => { if (H.screen() === "signin") H.render(); };   // only redraw if still on this screen
  const run = async (fn) => {
    if (acct.busy) return;
    acct.busy = true; acct.msg = ""; redo();
    try { await fn(await getAuth()); } catch (e) { acct.msg = "Sign-in did not work: " + e.message; }
    acct.busy = false; redo();
  };
  if (acct.step === "start") {
    acct.step = "pending";
    getAuth().then((a) => a.status()).then((st) => {
      acct.step = st.signedIn ? "in" : "out"; acct.email = st.email || acct.email; acct.personId = st.personId ?? null; acct.msg = st.problem ?? "";
      return st.signedIn ? getAuth().then((a) => a.passkeyCount()).then((n) => { acct.passkeys = n; }) : null;
    }).catch((e) => { acct.step = "out"; acct.msg = "Sign-in is not available: " + e.message; }).finally(redo);
  }
  wire({
    acctIn: () => { acct.email = $("acctEmail").value.trim(); const pw = $("acctPass").value; run(async (a) => {   // read both first: the redraw clears the boxes
      const r = await a.signInFirst(acct.email, pw);
      if (r.ok) { acct.step = "in"; acct.personId = r.personId; acct.viaPasskey = false; acct.passkeys = await a.passkeyCount(); H.afterSignIn?.(); } else acct.msg = r.error;
    }); },
    acctPk: () => run(async (a) => {
      const r = await a.signInPasskey();
      if (r.ok) { acct.step = "in"; acct.personId = r.personId; acct.email = r.email || acct.email; acct.viaPasskey = true; acct.passkeys = await a.passkeyCount(); acct.msg = r.problem ?? ""; H.afterSignIn?.(); }
      else acct.msg = r.error;
    }),
    acctAdd: () => run(async (a) => {
      const r = await a.addPasskey();
      if (r.ok) { acct.passkeys = await a.passkeyCount(); if (acct.passkeys === null) acct.passkeys = 1; acct.msg = "Passkey added. Sign out and try Sign in with passkey to prove it works."; }
      else acct.msg = r.error;
    }),
    acctRetire: async () => { if (!await ask("Replace the one-time password with a random one? Afterwards only your passkey signs you in on any device. A lost phone then needs a new one-time password from the dashboard.", "Replace", { danger: true })) return;
      run(async (a) => { const r = await a.retirePassword(); if (r.ok) acct.viaPasskey = false; acct.msg = r.ok ? "The one-time password is retired." : r.error; }); },
    acctOut: () => run(async (a) => { await a.signOut(); acct.step = "out"; acct.personId = null; acct.viaPasskey = false; acct.passkeys = null; }),
  });
}
