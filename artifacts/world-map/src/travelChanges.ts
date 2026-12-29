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
};

export type TravelList = keyof typeof LISTS;

export interface TravelChange {
  list: TravelList;
  action: keyof typeof ACTIONS;
  id: string;
  name: string;
  details: { firstYear?: number; lastYear?: number; timesVisited?: number };
}

/** The exact names the assistant should use. */
export const destinationNames = () =>
  Object.values(LISTS)
    .map((list) => `${list.label}: ${[...list.names.values()].map((d) => d.name).join("; ")}`)
    .join("\n");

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
    if (valid) changes.push({ list, action, ...found, details });
    else rejected.push(`${found.name} (years must be 1950–${currentYear}, visits 1–10)`);
  }
  return { changes, rejected };
}

export function describeChange({ list, action, name, details }: TravelChange): string {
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
  return `${ACTIONS[action]}: ${name}${list === "tcc" ? " (TCC)" : ""}${facts ? `, ${facts}` : ""}${effect}`;
}

/** Registered by the editable map while it is mounted. */
export interface TravelEditor {
  apply: (changes: TravelChange[]) => void;
  /** Flushes pending edits; resolves false if the save failed. */
  save: () => Promise<boolean>;
}

let editor: TravelEditor | null = null;

export const getTravelEditor = () => editor;

export function registerTravelEditor(next: TravelEditor): () => void {
  editor = next;
  return () => {
    if (editor === next) editor = null;
  };
}
