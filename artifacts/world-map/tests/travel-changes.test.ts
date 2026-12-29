import assert from "node:assert/strict";
import test from "node:test";
import {
  describeChange,
  mentionedNotes,
  registerTravelEditor,
  resolveChanges,
  snapshotPlaces,
  undoChanges,
  type PlaceState,
  type TravelChange,
  type TravelEditor,
  type TravelList,
} from "../src/travelChanges";

const YEAR = new Date().getFullYear();

const change = (name: unknown, action: unknown = "mark_visited", list: unknown = "countries", extra = {}) =>
  ({ list, name, action, ...extra });

/** Stands in for the editable map, with notes keyed by "list:id". */
function withNotes(t: test.TestContext, notes: Record<string, string> = {}) {
  t.after(
    registerTravelEditor({
      apply: () => assert.fail("validating a proposal must not apply it"),
      save: async () => assert.fail("validating a proposal must not save"),
      getNote: (list: TravelList, id: string) => notes[`${list}:${id}`] ?? "",
      getPlace: () => assert.fail("validating a proposal must not snapshot it"),
      setPlace: () => assert.fail("validating a proposal must not write"),
    }),
  );
}

test("matches names in each list to that destination's own ID", () => {
  const { changes, rejected } = resolveChanges([
    change("France"),
    change("California", "mark_visited", "us_states"),
    change("Ontario", "mark_visited", "ca_provinces"),
    change("Albania", "mark_visited", "tcc"),
    change("Albania"),
  ]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(
    changes.map(({ list, id, name }) => [list, id, name]),
    [
      ["countries", "250", "France"],
      ["us_states", "06", "California"],
      ["ca_provinces", "Ontario", "Ontario"],
      ["tcc", "Albania", "Albania"],
      ["countries", "008", "Albania"],
    ],
  );
});

test("ignores case, accents and surrounding space, and returns the real name", () => {
  const { changes, rejected } = resolveChanges([
    change("  fRaNcE "),
    change("cote d'ivoire"),
    change("saint-barthelemy", "mark_visited", "tcc"),
  ]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(changes.map((c) => c.name), ["France", "Côte d'Ivoire", "Saint-Barthélemy"]);
});

test("never guesses a destination from a partial, misspelled or wrong-list name", () => {
  const { changes, rejected } = resolveChanges([
    change("Fran"),
    change("Francee"),
    change("California"),
    change("France", "mark_visited", "us_states"),
    change(""),
  ]);
  assert.deepEqual(changes, []);
  assert.deepEqual(rejected, ["Fran", "Francee", "California", "France", ""].map((n) => `${n} (not found)`));
});

test("rejects unknown lists, actions and malformed items without throwing", () => {
  const { changes, rejected } = resolveChanges([
    change("France", "mark_visited", "parks"),
    change("France", "mark_visited", "toString"),
    change("France", "delete_everything"),
    change("France", "constructor"),
    change(250),
    null,
    "France",
  ]);
  assert.deepEqual(changes, []);
  assert.equal(rejected.length, 7);
});

test("keeps the valid changes when others in the same proposal are rejected", () => {
  const { changes, rejected } = resolveChanges([change("Atlantis"), change("Japan")]);
  assert.deepEqual(changes.map((c) => c.id), ["392"]);
  assert.deepEqual(rejected, ["Atlantis (not found)"]);
});

test("accepts visit details at the limits and omits missing ones", () => {
  const { changes, rejected } = resolveChanges([
    change("France", "mark_visited", "countries", { firstYear: 1950, lastYear: YEAR, timesVisited: 10 }),
    change("Japan", "mark_visited", "countries", { timesVisited: 1, firstYear: null }),
  ]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(changes.map((c) => c.details), [
    { firstYear: 1950, lastYear: YEAR, timesVisited: 10 },
    { timesVisited: 1 },
  ]);
});

test("rejects the whole change when any visit detail is invalid", () => {
  const invalid = [
    { firstYear: 1949 },
    { firstYear: YEAR + 1 },
    { lastYear: 1949 },
    { lastYear: YEAR + 1 },
    { timesVisited: 0 },
    { timesVisited: 11 },
    { timesVisited: 1.5 },
    { firstYear: "2001" },
    { firstYear: 2001, lastYear: Number.NaN },
  ];
  for (const details of invalid) {
    assert.deepEqual(
      resolveChanges([change("France", "mark_visited", "countries", details)]),
      { changes: [], rejected: [`France (years must be 1950–${YEAR}, visits 1–10)`] },
      JSON.stringify(details),
    );
  }
});

test("only mark_visited can carry visit details", () => {
  for (const action of ["unmark_visited", "add_to_bucket_list", "remove_from_bucket_list"]) {
    const { changes } = resolveChanges([
      change("France", action, "countries", { firstYear: 2001, timesVisited: 3 }),
    ]);
    assert.deepEqual(changes.map((c) => [c.action, c.details]), [[action, {}]]);
  }
});

test("describes every change type, including what it removes", () => {
  const describe = (action: string, list = "countries", extra = {}) =>
    describeChange(resolveChanges([change("Albania", action, list, extra)]).changes[0]);

  assert.equal(
    describe("mark_visited", "countries", { firstYear: 2001, lastYear: 2005, timesVisited: 10 }),
    "Mark visited: Albania, first visit 2001, latest visit 2005, visits 10+",
  );
  assert.equal(describe("unmark_visited"), "Remove from visited: Albania (deletes its visit years and count)");
  assert.equal(
    describe("add_to_bucket_list"),
    "Add to bucket list: Albania (if visited, this replaces that record and its years)",
  );
  assert.equal(describe("remove_from_bucket_list", "tcc"), "Remove from bucket list: Albania (TCC)");
});

test("set_note trims the new text and records the note it would replace", (t) => {
  withNotes(t, { "countries:250": "Old note" });
  const { changes, rejected } = resolveChanges([
    change("France", "set_note", "countries", { note: "  New note  " }),
    change("Japan", "set_note", "countries", { note: "x".repeat(280) }),
  ]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(changes.map((c) => [c.id, c.note, c.previousNote]), [
    ["250", "New note", "Old note"],
    ["392", "x".repeat(280), ""],
  ]);
  assert.equal(describeChange(changes[0]), "Note for France: “New note”");
});

test("delete_note records the note it would erase", (t) => {
  withNotes(t, { "tcc:Albania": "Tirana" });
  const { changes } = resolveChanges([change("Albania", "delete_note", "tcc")]);
  assert.equal(changes[0].previousNote, "Tirana");
  assert.equal(changes[0].note, undefined);
  assert.equal(describeChange(changes[0]), "Delete note: Albania (TCC)");
});

test("rejects empty, oversized, pointless and repeated note changes", (t) => {
  withNotes(t, { "countries:250": "Old note" });
  for (const note of [undefined, 5, "   ", "x".repeat(281)]) {
    assert.deepEqual(resolveChanges([change("France", "set_note", "countries", { note })]), {
      changes: [],
      rejected: ["France (notes must be 1–280 characters)"],
    });
  }
  assert.deepEqual(resolveChanges([change("Japan", "delete_note")]), {
    changes: [],
    rejected: ["Japan (there is no note to delete)"],
  });
  const repeated = resolveChanges([
    change("France", "set_note", "countries", { note: "First" }),
    change("france", "delete_note"),
  ]);
  assert.deepEqual(repeated.changes.map((c: TravelChange) => c.note), ["First"]);
  assert.deepEqual(repeated.rejected, ["France (only one note change at a time)"]);
});

test("rejects note changes when there is no editable map", () => {
  assert.deepEqual(resolveChanges([change("France", "set_note", "countries", { note: "Hi" })]), {
    changes: [],
    rejected: ["France (open your own map to change notes)"],
  });
});

test("shares notes only for places named as whole words", (t) => {
  withNotes(t, { "countries:562": "Niger note", "countries:566": "Nigeria note", "countries:250": "private" });
  assert.equal(mentionedNotes(["What did I write about nigeria?"]), 'Nigeria (Countries): "Nigeria note"\nNigeria (TCC): no note');
});

const place = (state: Partial<PlaceState> = {}): PlaceState =>
  ({ visited: false, bucket: false, details: {}, note: "", ...state });

/** Snapshots France before and after Apply, lets the user edit it, then undoes. */
function undoFrance(before: PlaceState, after: PlaceState, current: PlaceState) {
  let state = before;
  const editor = {
    getPlace: () => structuredClone(state),
    setPlace: (_list: TravelList, _id: string, next: PlaceState) => { state = next; },
  } as unknown as TravelEditor;
  const changes = resolveChanges([change("France")]).changes;
  const earlier = snapshotPlaces(editor, changes);
  state = after;
  const later = snapshotPlaces(editor, changes);
  state = current;
  const result = undoChanges(editor, earlier, later);
  return { state, ...result };
}

test("undo restores a removed visit with its years, count and note", () => {
  const before = place({ visited: true, details: { firstYear: 2001, timesVisited: 3 }, note: "Paris" });
  const after = place({ bucket: true });
  assert.deepEqual(undoFrance(before, after, after), { state: before, restored: 1, kept: [] });
});

test("undo keeps a status, year, count or note edited after Apply", () => {
  const visited = place({ visited: true, details: { firstYear: 2001 } });
  const edited = place({ visited: true, details: { firstYear: 1990 } });
  // The status was changed again.
  assert.deepEqual(undoFrance(visited, place(), place({ bucket: true })), {
    state: place({ bucket: true }), restored: 0, kept: ["France"],
  });
  // A newly added visit was given different details.
  assert.deepEqual(undoFrance(place(), visited, edited), { state: edited, restored: 0, kept: ["France"] });
  // Only the untouched year and note go back.
  assert.deepEqual(
    undoFrance(
      place({ visited: true, details: { firstYear: 2001, lastYear: 2005 }, note: "Old" }),
      place({ visited: true, details: { firstYear: 2002, lastYear: 2006 }, note: "New" }),
      place({ visited: true, details: { firstYear: 1990, lastYear: 2006, timesVisited: 4 }, note: "Mine" }),
    ),
    {
      state: place({ visited: true, details: { firstYear: 1990, lastYear: 2005, timesVisited: 4 }, note: "Mine" }),
      restored: 1,
      kept: ["France"],
    },
  );
});
