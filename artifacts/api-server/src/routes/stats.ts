import { Router, type IRouter, type Request, type Response } from "express";
import { db, userDestinationsTable, userMapDataTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";

const router: IRouter = Router();

const VALID_CATEGORIES = new Set(["country", "us_state", "ca_province", "tcc"]);

// ─── Caching ─────────────────────────────────────────────────────────────────
// These routes are public and community-wide, so slightly stale figures are fine.

const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map<string, { expires: number; value: Promise<unknown> }>();

// Concurrent misses share one query. Failures and empty results are not kept, so
// requests for unknown destination IDs cannot grow the cache.
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as Promise<T>;
  const value = load();
  cache.set(key, { expires: Date.now() + CACHE_TTL_MS, value });
  value.then(
    (result) => {
      if (result === null) cache.delete(key);
    },
    () => cache.delete(key),
  );
  return value;
}

// user_id is the primary key, so every row is a distinct user.
const totalUsersCount = () =>
  cached("totalUsers", async () => {
    const [row] = await db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(userMapDataTable);
    return row?.count ?? 0;
  });

// ─── GET /stats/aggregate?category=X&limit=N ──────────────────────────────────

router.get("/stats/aggregate", async (req: Request, res: Response) => {
  const { category, limit: limitStr } = req.query as {
    category?: string;
    limit?: string;
  };

  if (!category || !VALID_CATEGORIES.has(category)) {
    res
      .status(400)
      .json({ error: "category must be one of: country, us_state, ca_province, tcc" });
    return;
  }

  const limit = Math.min(200, Math.max(1, parseInt(limitStr ?? "50", 10) || 50));

  try {
    const body = await cached(`aggregate:${category}:${limit}`, async () => {
      const [destinations, totalUsers] = await Promise.all([
        db
          .select({
            destinationId: userDestinationsTable.destinationId,
            visitedCount: sql<number>`COUNT(*) FILTER (WHERE ${userDestinationsTable.isVisited})::int`,
            bucketCount: sql<number>`COUNT(*) FILTER (WHERE ${userDestinationsTable.isBucket})::int`,
          })
          .from(userDestinationsTable)
          .where(eq(userDestinationsTable.category, category))
          .groupBy(userDestinationsTable.destinationId)
          .orderBy(
            sql`COUNT(*) FILTER (WHERE ${userDestinationsTable.isVisited}) DESC`,
          )
          .limit(limit),
        totalUsersCount(),
      ]);
      return { category, totalUsers, destinations };
    });

    res.json(body);
  } catch (err) {
    req.log.error({ err }, "Error fetching aggregate stats");
    res.status(500).json({ error: "Failed to fetch aggregate stats" });
  }
});

// ─── GET /stats/destination/:category/:id ────────────────────────────────────

router.get(
  "/stats/destination/:category/:id",
  async (req: Request, res: Response) => {
    const category = String(req.params.category);
    const destinationId = String(req.params.id);

    if (!VALID_CATEGORIES.has(category)) {
      res
        .status(400)
        .json({ error: "category must be one of: country, us_state, ca_province, tcc" });
      return;
    }

    try {
      const body = await cached(`destination:${category}:${destinationId}`, async () => {
        const [destResult, totalUsers] = await Promise.all([
          db
            .select({
              visitedCount: sql<number>`COUNT(*) FILTER (WHERE ${userDestinationsTable.isVisited})::int`,
              bucketCount: sql<number>`COUNT(*) FILTER (WHERE ${userDestinationsTable.isBucket})::int`,
            })
            .from(userDestinationsTable)
            .where(
              sql`${userDestinationsTable.category} = ${category} AND ${userDestinationsTable.destinationId} = ${destinationId}`,
            ),
          totalUsersCount(),
        ]);

        const visitedCount = destResult[0]?.visitedCount ?? 0;
        const bucketCount = destResult[0]?.bucketCount ?? 0;
        if (visitedCount === 0 && bucketCount === 0) return null;

        const pct = (n: number) =>
          totalUsers > 0 ? Math.round((n / totalUsers) * 1000) / 10 : 0;
        return {
          category,
          destinationId,
          visitedCount,
          bucketCount,
          totalUsers,
          visitedPct: pct(visitedCount),
          bucketPct: pct(bucketCount),
        };
      });

      if (body === null) {
        res.status(404).json({ error: "No data found for this destination" });
        return;
      }

      res.json(body);
    } catch (err) {
      req.log.error({ err }, "Error fetching destination stats");
      res.status(500).json({ error: "Failed to fetch destination stats" });
    }
  },
);

export default router;
