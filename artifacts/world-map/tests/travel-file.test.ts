import assert from "node:assert/strict";
import { test } from "node:test";
import * as XLSX from "xlsx";

import { COUNTRY_DATA, US_STATE_DATA, CA_PROVINCE_DATA } from "../src/countryData";
import { TCC_DATA } from "../src/tccData";
import { buildTravelCSV, readTravelRows, templateRows } from "../src/travelFile";

const read = (csv: string) => {
  const wb = XLSX.read(csv, { type: "string", raw: true });
  return readTravelRows(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "" }));
};

test("every destination survives an export and re-import in its own list", () => {
  const ids = [
    Object.keys(COUNTRY_DATA),
    Object.keys(US_STATE_DATA),
    Object.keys(CA_PROVINCE_DATA),
    TCC_DATA.map((t) => t.name),
  ];
  const details = { timesVisited: 10, firstYear: 1998, lastYear: 2026 };
  const [c, s, p, t] = ids.map((list) => new Set(list));
  const [cd, sd, pd, td] = ids.map((list) => Object.fromEntries(list.map((id) => [id, details])));
  const { matches, unmatched } = read(buildTravelCSV(c, s, p, t, cd, sd, pd, td));

  assert.deepEqual(unmatched, []);
  for (const [i, category] of (["country", "state", "province", "tcc"] as const).entries()) {
    const found = matches.filter((m) => m.category === category);
    assert.deepEqual(found.map((m) => m.id).sort(), [...ids[i]].sort());
    assert.ok(found.every((m) => m.details.timesVisited === 10 && m.details.firstYear === 1998));
  }
});

test("the template imports each example into its stated category", () => {
  const { matches, unmatched } = read(templateRows().map((r) => r.join(",")).join("\n"));
  assert.deepEqual(unmatched, []);
  assert.deepEqual(matches.map((m) => m.category), ["country", "state", "province", "tcc"]);
});

test("older Type files still work and unknown categories are not guessed", () => {
  const { matches, unmatched } = readTravelRows([
    { Name: "Georgia", Type: "state" },
    { Name: "France", Category: "Contry" },
  ]);
  assert.deepEqual(matches.map((m) => [m.category, m.id]), [["state", "13"]]);
  assert.deepEqual(unmatched, ["France"]);
});
