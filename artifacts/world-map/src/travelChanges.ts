import { COUNTRY_DATA, US_STATE_DATA, CA_PROVINCE_DATA } from "./countryData";
import { TCC_DATA } from "./tccData";

// Changes the travel assistant proposes. The model only suggests them: they are
// validated here and applied by the map after the user confirms.

const normalize = (name: string) =>
  name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

const byName = (entries: Array<[id: string, name: string]>) =>
  new Map(entries.map(([id, name]) => [normalize(name), { id, name }]));

const LISTS = {
  countries: { label: "Countries", names: byName(Object.entries(COUNTRY_DATA).map(([id, i]) => [id, i.name])) },
  us_states: { label: "U.S. states", names: byName(Object.entries(US_STATE_DATA).map(([id, i]) => [id, i.name])) },
  ca_provinces: { label: "Canadian provinces", names: byName(Object.entries(CA_PROVINCE_DATA).map(([id, i]) => [id, i.name])) },
  tcc: { label: "TCC", names: byName(TCC_DATA.map((t) => [t.name, t.name])) },
};

const ACTIONS = {
  mark_visited: "Mark visited",
  unmark_visited: "Remove from visited",
  add_to_bucket_list: "Add to bucket list",
  remove_from_bucket_list: "Remove from bucket list",
  set_note: "Note",
  delete_note: "Delete note",
};

// Same limit as the note field on the map.
const MAX_NOTE_LENGTH = 280;
// Keeps the request within the server's size limit.
const MAX_SHARED_NOTES = 30;

export type TravelList = keyof typeof LISTS;

export interface TravelChange {
  list: TravelList;
  action: keyof typeof ACTIONS;
  id: string;
  name: string;
  details: { firstYear?: number; lastYear?: number; timesVisited?: number };
  /** New text for set_note. */
  note?: string;
  /** The saved note when a note change was proposed; "" if there was none. */
  previousNote?: string;
}

/** The exact names the assistant should use. */
export const destinationNames = () =>
  Object.values(LISTS)
    .map((list) => `${list.label}: ${[...list.names.values()].map((d) => d.name).join("; ")}`)
    .join("\n");

/**
 * Saved notes for the destinations the user has named in their messages. Other
 * notes are never sent to the assistant.
 */
export function mentionedNotes(userMessages: string[]): string {
  if (!editor) return "";
  const text = ` ${normalize(userMessages.join("\n")).replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const lines: string[] = [];
  for (const [list, { label, names }] of Object.entries(LISTS)) {
    for (const [key, { id, name }] of names) {
      if (!text.includes(` ${key.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `)) continue;
      const note = editor.getNote(list as TravelList, id);
      if (note) lines.push(`${name} (${label}): ${JSON.stringify(note)}`);
      else lines.push(`${name} (${label}): no note`);
    }
  }
  return lines.slice(0, MAX_SHARED_NOTES).join("\n");
}

export function resolveChanges(raw: unknown[]): { changes: TravelChange[]; rejected: string[] } {
  const changes: TravelChange[] = [];
  const rejected: string[] = [];
  const currentYear = new Date().getFullYear();
  for (const item of raw) {
    const c = (item ?? {}) as Record<string, unknown>;
    const label = typeof c.name === "string" ? c.name : "Unnamed destination";
    const list = c.list as TravelList;
    const action = c.action as TravelChange["action"];
    const found = Object.hasOwn(LISTS, list) ? LISTS[list].names.get(normalize(label)) : undefined;
    if (!found || !Object.hasOwn(ACTIONS, action)) {
      rejected.push(`${label} (not found)`);
      continue;
    }
    const details: TravelChange["details"] = {};
    let valid = true;
    if (action === "mark_visited") {
      // Same limits as the visit details form (10 means "10+").
      for (const [key, min, max] of [["firstYear", 1950, currentYear], ["lastYear", 1950, currentYear], ["timesVisited", 1, 10]] as const) {
        const value = c[key];
        if (value === undefined || value === null) continue;
        if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) details[key] = value;
        else valid = false;
      }
    }
    if (action === "set_note" || action === "delete_note") {
      const previousNote = editor?.getNote(list, found.id);
      const note = typeof c.note === "string" ? c.note.trim() : "";
      const problem =
        previousNote === undefined ? "open your own map to change notes"
        : changes.some((o) => o.list === list && o.id === found.id && o.previousNote !== undefined) ? "only one note change at a time"
        : action === "delete_note" && !previousNote ? "there is no note to delete"
        : action === "set_note" && (!note || note.length > MAX_NOTE_LENGTH) ? `notes must be 1–${MAX_NOTE_LENGTH} characters`
        : null;
      if (problem) rejected.push(`${found.name} (${problem})`);
      else changes.push({ list, action, ...found, details, previousNote, ...(action === "set_note" && { note }) });
    } else if (valid) changes.push({ list, action, ...found, details });
    else rejected.push(`${found.name} (years must be 1950–${currentYear}, visits 1–10)`);
  }
  return { changes, rejected };
}

export function describeChange({ list, action, name, details, note }: TravelChange): string {
  const facts = [
    details.firstYear && `first visit ${details.firstYear}`,
    details.lastYear && `latest visit ${details.lastYear}`,
    details.timesVisited && `visits ${details.timesVisited === 10 ? "10+" : details.timesVisited}`,
  ].filter(Boolean).join(", ");
  // Visited and bucket list are exclusive, so say what else a change removes.
  const effect =
    action === "add_to_bucket_list" ? " (if visited, this replaces that record and its years)"
    : action === "unmark_visited" ? " (deletes its visit years and count)"
    : "";
  const place = `${name}${list === "tcc" ? " (TCC)" : ""}`;
  if (action === "set_note") return `${ACTIONS[action]} for ${place}: “${note}”`;
  return `${ACTIONS[action]}: ${name}${list === "tcc" ? " (TCC)" : ""}${facts ? `, ${facts}` : ""}${effect}`;
}

export interface VisitDetails {
  firstYear?: number;
  lastYear?: number;
  timesVisited?: number;
}

/** Everything a change can touch for one destination. */
export interface PlaceState {
  visited: boolean;
  bucket: boolean;
  details: VisitDetails;
  note: string;
}

export interface PlaceSnapshot {
  list: TravelList;
  id: string;
  name: string;
  state: PlaceState;
}

/** The current state of each destination the changes touch. */
export function snapshotPlaces(from: TravelEditor, changes: TravelChange[]): PlaceSnapshot[] {
  const places = new Map(changes.map((c) => [`${c.list}:${c.id}`, c]));
  return [...places.values()].map(({ list, id, name }) => ({ list, id, name, state: from.getPlace(list, id) }));
}

const DETAIL_KEYS = ["firstYear", "lastYear", "timesVisited"] as const;
const sameStatus = (a: PlaceState, b: PlaceState) => a.visited === b.visited && a.bucket === b.bucket;
const sameDetails = (a: PlaceState, b: PlaceState) => DETAIL_KEYS.every((k) => a.details[k] === b.details[k]);

/**
 * Puts back what applying changes altered, except values edited since then.
 * `before` and `after` are snapshots taken on either side of Apply.
 */
export function undoChanges(target: TravelEditor, before: PlaceSnapshot[], after: PlaceSnapshot[]) {
  let restored = 0;
  const kept: string[] = [];
  before.forEach(({ list, id, name, state: old }, i) => {
    const applied = after[i].state;
    const current = target.getPlace(list, id);
    const next = { ...current, details: { ...current.details } };
    let edited = false;
    let changed = false;

    if (!sameStatus(old, applied)) {
      // Visit details belong to the visited status, so restore them together.
      if (sameStatus(current, applied) && sameDetails(current, applied)) {
        Object.assign(next, { visited: old.visited, bucket: old.bucket, details: { ...old.details } });
        changed = true;
      } else if (!sameStatus(current, old) || !sameDetails(current, old)) edited = true;
    } else {
      for (const key of DETAIL_KEYS) {
        if (old.details[key] === applied.details[key]) continue;
        if (sameStatus(current, applied) && current.details[key] === applied.details[key]) {
          next.details[key] = old.details[key];
          changed = true;
        } else if (current.details[key] !== old.details[key]) edited = true;
      }
    }
    if (old.note !== applied.note) {
      if (current.note === applied.note) {
        next.note = old.note;
        changed = true;
      } else if (current.note !== old.note) edited = true;
    }

    if (changed) {
      target.setPlace(list, id, next);
      restored++;
    }
    if (edited) kept.push(`${name}${list === "tcc" ? " (TCC)" : ""}`);
  });
  return { restored, kept };
}

/** Registered by the editable map while it is mounted. */
export interface TravelEditor {
  apply: (changes: TravelChange[]) => void;
  /** Flushes pending edits; resolves false if the save failed. */
  save: () => Promise<boolean>;
  getNote: (list: TravelList, id: string) => string;
  getPlace: (list: TravelList, id: string) => PlaceState;
  /** Replaces everything saved for a destination, apart from photos. */
  setPlace: (list: TravelList, id: string, state: PlaceState) => void;
}

let editor: TravelEditor | null = null;

export const getTravelEditor = () => editor;

export function registerTravelEditor(next: TravelEditor): () => void {
  editor = next;
  return () => {
    if (editor === next) editor = null;
  };
}
