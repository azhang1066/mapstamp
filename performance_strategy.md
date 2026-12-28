# Performance Strategy

## Hot paths
- World map rendering and hover in `artifacts/world-map/src/App.tsx`.
- Signed-in load and autosave: `GET/PUT /api/map-data`, `GET /api/profile/me`.
- `GET /api/connections` and `GET /api/compare/:id` (polled every 30 s by the compare view).

## Large / growing tables
- Expected to grow with users: `user_destinations`, `user_photos`, `user_profiles`, `map_shares`. Actual sizes unknown.

## Notes
- Deployment is autoscale; no deployment logs were available on the first scan, so findings are source-based.
- `/api/leaderboard` and `/api/stats/*` are not called by the web app.

## Dismissed categories
- (None yet)
