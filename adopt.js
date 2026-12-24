// Step 126: a second person signing in on a phone that is still empty.
// A new phone starts as the built-in person ("awp") with a gym of its own. Someone else signing in must not push that person's rows (the
// database refuses them) or log under that person's name. So the first time sync has a signed-in person, the phone either
//   "same"  is already that person: nothing changes;
//   "fresh" has nothing of its own (no workouts, sets or settings): it starts again as that person, with one gym of their own;
//   "busy"  holds real data for another person: sync stays off and says so, nothing is changed or lost.
// Pure, so it can be tested without a network.
import { migrateLegacy } from "./store.js";
import { toStoreV4 } from "./schema4.js";
import { openDb, rowsOf, rowOf } from "./db.js";
import { newGymId } from "./gym.js";
import { rowKey, hashRow, syncRow } from "./sync.js";

// Tables that hold anything a person did or set. The built-in person and gym start with none of them.
const OWN_DATA = ["workout", "workout_type", "workout_exercise", "logged_set", "garmin_activity", "garmin_day", "challenge_attempt", "personal_setup"];

// "same", "fresh" or "busy" (see above); "wait" when no person is known yet.
export function planAdopt(db, personId) {
  if (!personId) return "wait";
  if (db.currentPerson === personId) return "same";
  const empty = OWN_DATA.every((t) => rowsOf(db, t).length === 0) && rowsOf(db, "person").length <= 1 && rowsOf(db, "gym").filter((g) => !g.outdoors).length <= 1;
  return empty ? "fresh" : "busy";
}

// The db a person starts from on a new phone: themselves (named by their id until the server's name arrives), one gym of their own with
// the built-in exercises, and the sync's snapshot with their person row already in it, so the placeholder name is never sent over the real one.
// Returns { db, snapshot }.
export function adoptedDb(personId, random) {
  const gymId = newGymId([], random);
  const store = migrateLegacy({}, { gymId, personId, personName: personId, gymName: "My gym" });
  const db = openDb(toStoreV4(store, []));
  const row = rowOf(db, "person", { id: personId });
  return { db, snapshot: { [rowKey("person", row)]: hashRow(syncRow("person", row)) } };
}
