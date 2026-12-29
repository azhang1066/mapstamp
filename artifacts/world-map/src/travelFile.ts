import { COUNTRY_DATA, US_STATE_DATA, CA_PROVINCE_DATA } from "./countryData";
import { TCC_DATA, TCC_REGIONS } from "./tccData";

// The one definition of the travel file format. Export, import and the
// downloadable template all use these column and category names.

const COLUMNS = ["Category", "Name", "Region", "Times Visited", "First Year", "Most Recent Year"] as const;

const CATEGORIES = {
  country: "Country",
  state: "US State",
  province: "Canadian Province",
  tcc: "TCC",
} as const;

export type TravelCategory = keyof typeof CATEGORIES;

interface VisitDetails {
  timesVisited?: number;
  firstYear?: number;
  lastYear?: number;
}

export interface ImportMatch {
  category: TravelCategory;
  id: string;
  details: VisitDetails;
}

interface Destination { id: string; name: string; region: string }

const DESTINATIONS: Record<TravelCategory, Destination[]> = {
  country: Object.entries(COUNTRY_DATA).map(([id, i]) => ({ id, name: i.name, region: i.continent ?? "" })),
  state: Object.entries(US_STATE_DATA).map(([id, i]) => ({ id, name: i.name, region: "United States" })),
  province: Object.entries(CA_PROVINCE_DATA).map(([id, i]) => ({ id, name: i.name, region: "Canada" })),
  tcc: TCC_DATA.map((t) => ({ id: t.name, name: t.name, region: TCC_REGIONS[t.region]?.name ?? t.region })),
};

export function buildTravelCSV(
  visitedCountries: Set<string>,
  visitedStates: Set<string>,
  visitedProvinces: Set<string>,
  visitedTcc: Set<string>,
  countryDetails: Record<string, VisitDetails>,
  stateDetails: Record<string, VisitDetails>,
  provinceDetails: Record<string, VisitDetails>,
  tccDetails: Record<string, VisitDetails>,
): string {
  const lists = {
    country: [visitedCountries, countryDetails],
    state: [visitedStates, stateDetails],
    province: [visitedProvinces, provinceDetails],
    tcc: [visitedTcc, tccDetails],
  } as const;
  const esc = (v: string | number | undefined) => {
    const s = String(v ?? "");
    return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows: Array<ReadonlyArray<string | number | undefined>> = [COLUMNS];
  for (const category of Object.keys(CATEGORIES) as TravelCategory[]) {
    const [visited, details] = lists[category];
    for (const d of DESTINATIONS[category].filter((x) => visited.has(x.id)).sort((a, b) => a.name.localeCompare(b.name))) {
      const info = details[d.id];
      const times = info?.timesVisited === 10 ? "10+" : info?.timesVisited;
      rows.push([CATEGORIES[category], d.name, d.region, times, info?.firstYear, info?.lastYear]);
    }
  }
  return rows.map((r) => r.map(esc).join(",")).join("\n");
}

/** Header and example rows for the downloadable template. */
export const templateRows = (): Array<Array<string | number>> => [
  [...COLUMNS],
  [CATEGORIES.country, "France", "Europe", 3, 2010, 2023],
  [CATEGORIES.state, "Georgia", "United States", 5, 2005, 2024],
  [CATEGORIES.province, "Ontario", "Canada", 2, 2018, 2022],
  [CATEGORIES.tcc, "England", "Europe & Mediterranean", 1, 2022, 2022],
];

const clean = (value: unknown) => String(value ?? "").trim().toLowerCase();

// "state" and "province" are what earlier templates used.
const CATEGORY_BY_LABEL = new Map<string, TravelCategory>([
  ...Object.entries(CATEGORIES).map(([key, label]) => [clean(label), key as TravelCategory] as const),
  ["state", "state"],
  ["province", "province"],
]);

function parseNumber(value: unknown, min: number, max: number): number | undefined {
  const n = parseInt(clean(value), 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/** Reads spreadsheet rows keyed by column header. */
export function readTravelRows(rows: Array<Record<string, unknown>>): { matches: ImportMatch[]; unmatched: string[] } {
  const matches: ImportMatch[] = [];
  const unmatched: string[] = [];
  for (const row of rows) {
    const cells = new Map(Object.entries(row).map(([key, value]) => [clean(key), value]));
    const cell = (column: (typeof COLUMNS)[number]) => cells.get(clean(column));
    const name = String(cell("Name") ?? "").trim();
    if (!name) continue;
    // Earlier templates called the category column "Type".
    const label = clean(cell("Category") || cells.get("type"));
    // Only a row with no category is matched by name alone. An unknown one is
    // reported rather than guessed, so it can't land in the wrong list.
    const candidates = label
      ? [CATEGORY_BY_LABEL.get(label)].filter((c): c is TravelCategory => !!c)
      : (Object.keys(CATEGORIES) as TravelCategory[]);
    let match: ImportMatch | undefined;
    for (const category of candidates) {
      const found = DESTINATIONS[category].find((d) => clean(d.name) === clean(name));
      if (!found) continue;
      const times = parseNumber(cell("Times Visited"), 1, Infinity);
      const firstYear = parseNumber(cell("First Year"), 1900, 2100);
      const lastYear = parseNumber(cell("Most Recent Year"), 1900, 2100);
      match = {
        category,
        id: found.id,
        details: {
          ...(times !== undefined && { timesVisited: Math.min(times, 10) }),
          ...(firstYear !== undefined && { firstYear }),
          ...(lastYear !== undefined && { lastYear }),
        },
      };
      break;
    }
    if (match) matches.push(match);
    else unmatched.push(name);
  }
  return { matches, unmatched };
}
