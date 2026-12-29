import { COUNTRY_DATA, US_STATE_DATA, CA_PROVINCE_DATA } from "./countryData";
import { TCC_DATA } from "./tccData";

interface Details { firstYear?: number; lastYear?: number; timesVisited?: number }

// Only these fields are read; see mentionedNotes in travelChanges.ts for notes.
const LISTS = [
  { label: "Countries", visited: "visitedCountries", bucket: "bucketCountries", details: "countryDetails", names: COUNTRY_DATA, total: Object.keys(COUNTRY_DATA).length },
  { label: "U.S. states", visited: "visitedStates", bucket: "bucketStates", details: "stateDetails", names: US_STATE_DATA, total: Object.keys(US_STATE_DATA).length },
  { label: "Canadian provinces", visited: "visitedProvinces", bucket: "bucketProvinces", details: "provinceDetails", names: CA_PROVINCE_DATA, total: Object.keys(CA_PROVINCE_DATA).length },
  { label: "TCC destinations", visited: "tccVisited", bucket: "tccBucket", details: "tccDetails", names: null, total: TCC_DATA.length },
];

/** Plain-text summary of a GET /api/map-data payload. */
export function summarizeTravel(data: Record<string, unknown> | null): string {
  return LISTS.map((list) => {
    const name = (id: string) => list.names?.[id]?.name ?? id;
    const ids = (key: string) => (Array.isArray(data?.[key]) ? (data[key] as string[]) : []);
    const details = (data?.[list.details] ?? {}) as Record<string, Details>;
    const visited = ids(list.visited).map((id) => {
      const d = details[id] ?? {};
      const facts = [
        d.firstYear && `first ${d.firstYear}`,
        d.lastYear && `latest ${d.lastYear}`,
        d.timesVisited && `visits ${d.timesVisited >= 10 ? "10+" : d.timesVisited}`,
      ].filter(Boolean).join(", ");
      return facts ? `${name(id)} (${facts})` : name(id);
    });
    const bucket = ids(list.bucket).map(name);
    return [
      `${list.label}: ${visited.length} of ${list.total} visited`,
      `Visited: ${visited.join("; ") || "none"}`,
      `Bucket list (${bucket.length}): ${bucket.join("; ") || "none"}`,
    ].join("\n");
  }).join("\n\n");
}
