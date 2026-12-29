import { expect, test, type Page } from "@playwright/test";

// The assistant's reply is stubbed; everything after it (validation, the
// confirmation buttons, applying and cloud saving) is the real app.

const SEED = {
  schemaVersion: 2,
  visitedCountries: ["250", "380"], // France, Italy
  visitedStates: ["06"], // California
  visitedProvinces: [],
  tccVisited: ["Albania"],
  bucketCountries: ["392", "724"], // Japan, Spain
  bucketStates: [],
  bucketProvinces: ["Ontario"],
  tccBucket: ["Abkhazia"],
  countryDetails: {
    "250": { firstYear: 2001, lastYear: 2005, timesVisited: 3 },
    "380": { firstYear: 1999 }, // never mentioned by the assistant
  },
  stateDetails: { "06": { firstYear: 2010, timesVisited: 2 } },
  provinceDetails: {},
  tccDetails: { Albania: { firstYear: 2015 } },
  notesByKey: {
    "shortnote:country:250": "Paris",
    "shortnote:country:380": "Rome",
    "shortnote:state:06": "Coast",
  },
};

const PROPOSED = [
  // Marking a visit keeps the details that are not being changed.
  { list: "countries", name: "france", action: "mark_visited", lastYear: 2020 },
  // Visiting a bucket list place takes it off the bucket list, and vice versa.
  { list: "countries", name: "Japan", action: "mark_visited", firstYear: 2018 },
  { list: "us_states", name: "California", action: "add_to_bucket_list" },
  { list: "ca_provinces", name: "Ontario", action: "remove_from_bucket_list" },
  { list: "tcc", name: "Albania", action: "unmark_visited" },
  { list: "countries", name: "France", action: "set_note", note: "Lyon" },
  { list: "us_states", name: "California", action: "delete_note" },
  { list: "countries", name: "Atlantis", action: "mark_visited" },
];

const EXPECTED = {
  visitedCountries: ["250", "380", "392"],
  visitedStates: [],
  visitedProvinces: [],
  tccVisited: [],
  bucketCountries: ["724"],
  bucketStates: ["06"],
  bucketProvinces: [],
  tccBucket: ["Abkhazia"],
  countryDetails: {
    "250": { firstYear: 2001, lastYear: 2020, timesVisited: 3 },
    "380": { firstYear: 1999 },
    "392": { firstYear: 2018 },
  },
  stateDetails: {},
  provinceDetails: {},
  tccDetails: {},
  notesByKey: { "shortnote:country:250": "Lyon", "shortnote:country:380": "Rome" },
};

async function cloudData(page: Page) {
  const data = await page.evaluate(async () => {
    const response = await fetch("/api/map-data", { credentials: "include", cache: "no-store" });
    return ((await response.json()) as { data: Record<string, unknown> }).data;
  });
  // Only the fields under test, with list order ignored.
  return Object.fromEntries(
    Object.keys(EXPECTED).map((key) => [key, Array.isArray(data[key]) ? [...(data[key] as string[])].sort() : data[key]]),
  );
}

const seeded = Object.fromEntries(Object.keys(EXPECTED).map((key) => [key, SEED[key as keyof typeof SEED]]));

/** Seeds the cloud, loads the map from it and asks the stubbed assistant. */
async function openWithProposal(page: Page) {
  await page.route("**/api/assistant/chat", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: [{ changes: PROPOSED }, { done: true }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""),
    }),
  );
  await page.goto("/");
  await expect(page.getByTestId("map-canvas")).toBeVisible();
  const status = await page.evaluate(async (seed) => {
    const response = await fetch("/api/map-data", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(seed),
    });
    return response.status;
  }, SEED);
  expect(status, "seed cloud map data").toBe(200);
  await page.reload();
  await expect(page.getByTestId("bucket-list-total")).toHaveText("4");

  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().endsWith("/api/map-data")) writes.push(request.url());
  });

  await page.getByRole("button", { name: "Open travel assistant" }).click();
  const chat = page.getByRole("region", { name: "Travel assistant" });
  await chat.getByRole("textbox", { name: "Your question" }).fill("Update my travels");
  await chat.getByRole("button", { name: "Send" }).click();

  await expect(chat.getByRole("listitem")).toHaveCount(7);
  await expect(chat.getByText("Skipped: Atlantis (not found)")).toBeVisible();
  await expect(chat.getByText("Replaces current note: “Paris”")).toBeVisible();
  return { chat, writes };
}

test("Cancel leaves the traveler's data untouched", async ({ page }) => {
  const { chat, writes } = await openWithProposal(page);

  await chat.getByRole("button", { name: "Cancel" }).click();
  await expect(chat.getByText("Not applied.")).toBeVisible();
  await expect(chat.getByRole("button", { name: "Apply" })).toHaveCount(0);

  // Wait beyond the map's debounced save.
  await page.waitForTimeout(3500);
  expect(writes).toHaveLength(0);
  await page.reload();
  await expect(page.getByTestId("bucket-list-total")).toHaveText("4");
  expect(await cloudData(page)).toEqual(seeded);
});

test("Undo restores the earlier data and saves it", async ({ page }) => {
  const { chat } = await openWithProposal(page);

  await chat.getByRole("button", { name: "Apply" }).click();
  await expect(chat.getByText("Applied and saved.")).toBeVisible();

  await chat.getByRole("button", { name: "Undo" }).click();
  await expect(chat.getByText("Undone and saved.")).toBeVisible();
  await expect(chat.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(page.getByTestId("bucket-list-total")).toHaveText("4");
  expect(await cloudData(page)).toEqual(seeded);
});

test("Apply makes exactly the proposed changes and they survive a reload", async ({ page }) => {
  const { chat, writes } = await openWithProposal(page);

  // Proposing alone must not change anything.
  expect(writes).toHaveLength(0);
  expect(await cloudData(page)).toEqual(seeded);

  await chat.getByRole("button", { name: "Apply" }).click();
  await expect(chat.getByText("Applied and saved.")).toBeVisible();
  expect(await cloudData(page)).toEqual(EXPECTED);

  // Drop the browser's copy so the reload can only show what the cloud kept.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (/^(wm_|shortnote:)/.test(key)) localStorage.removeItem(key);
    }
  });
  await page.reload();
  await expect(page.getByTestId("bucket-list-total")).toHaveText("3");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("shortnote:country:250")))
    .toBe("Lyon");
  await page.waitForTimeout(3500);
  expect(await cloudData(page)).toEqual(EXPECTED);
});
