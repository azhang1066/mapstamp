# World Map Travel Tracker

An interactive travel journal for tracking where you have been, planning where to go next, and comparing your travels with friends.

Explore countries, U.S. states, Canadian provinces, and Travelers’ Century Club (TCC) destinations on a single map. Use the app as a guest for browser-local tracking, or sign in to synchronize your travel records.

## Features

- **World Map and TCC modes:** switch between the world map and the bundled 330-entry TCC list across 12 regions.
- **Travel tracking:** mark destinations as visited or add them to your bucket list.
- **Destination details:** record first/latest visit years, visit counts, notes, and private photos.
- **Statistics and year filtering:** explore travel totals and progress over time.
- **Connections:** find travelers by username and manage connection requests.
- **Compare Maps:** overlay your travel data with one accepted connection, with separate colors and patterns, layer visibility, opacity controls, and a World Map/TCC toggle.
- **Comparison insights:** see shared destinations, unique visits, bucket-list overlap, regional breakdowns, timelines, and a similarity score.
- **Import and export:** transfer travel records and download map images.
- **Travel assistant:** a chat button where signed-in users can ask about travel or how to use the site. It can read your saved places, bucket list, visit years and counts, but not notes or photos.
- **Public map snapshots:** share a read-only snapshot with a social preview.

## Using the website

1. Open the map and choose **World Map** or **TCC**.
2. Select a destination on the map or in its list to view details and update its travel status.
3. Sign in to save travel records to your account. Choose a username when prompted.
4. Open **Connections** to find another traveler and send a request.
5. Once the request is accepted, choose **Compare maps** on their connection card, or use **Compare** in the main toolbar.

### Comparing travel histories

The comparison view is available at `/compare/:username` and requires sign-in and an accepted connection.

- Toggle either traveler’s layer, adjust opacity, show only shared visits, or display bucket-list overlap.
- Swap perspective to reverse the two map encodings.
- Hover over or select a destination to see both travelers’ recorded status, years, and visit counts.
- Open the statistics sidebar on desktop or bottom sheet on mobile.
- Download an image of the comparison map and legend.

**Filter by Year is cumulative:** selecting 2020 shows places first known to have been visited on or before 2020. The earliest selectable year is the earliest recorded visit year from either traveler. If a first visit year is missing, the latest recorded year is used instead. Undated visits appear only when the filter is off. Visit counts remain lifetime totals for the displayed destinations.

## Privacy and data handling

- Guest travel progress is stored in the current browser; clearing browser storage can remove it.
- Signed-in travel progress is synchronized with the server. The app loads account data before enabling the editable map.
- Comparisons are read-only and restricted to accepted connections. Friend data stays in temporary React Query cache, not local travel storage.
- Comparison responses exclude notes, photos, favorites, and private map payloads.
- Public shares are snapshots, not live account views. Anyone with the link can view the included destinations and any notes chosen for sharing; private photos and visit-year details are excluded.
- Comparison views are not published as public share snapshots.

## Technology

| Area | Stack |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, Radix UI |
| Maps | react-simple-maps, TopoJSON, D3 |
| Charts and animation | Recharts, Framer Motion |
| Routing and API state | Wouter, TanStack React Query |
| Authentication | Clerk |
| Backend | Node.js, Express |
| Database | PostgreSQL, Drizzle ORM |
| API contract | OpenAPI, Orval, generated React Query hooks and Zod schemas |
| Photo storage | Replit Object Storage |
| Tests | Vitest, Supertest, Node test runner, Playwright |
| Workspace | pnpm monorepo |

## Project structure

```text
artifacts/
  world-map/          Main React website
  api-server/         Express API and public share endpoints
  mockup-sandbox/     Component design previews
lib/
  api-spec/           OpenAPI contract and code generation
  api-client-react/   Generated API hooks and fetch client
  api-zod/            Generated response/request validation
  db/                 Database schemas and scripts
scripts/
  post-merge.sh       Dependency and database setup after merges
PROJECT.md            Detailed architecture and API documentation
```

## Development setup

### Prerequisites

- Node.js 24
- pnpm 10
- A development PostgreSQL database
- Clerk configuration for browser and server authentication
- Object Storage configuration for photo uploads

Use **pnpm**, not npm or Yarn. The workspace’s installation script rejects other package managers.

### Configuration

Provide environment variables through the environment’s secret/configuration facilities. Do not commit credentials or populated environment files.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Server-side PostgreSQL connection |
| `CLERK_SECRET_KEY` | Server-side Clerk authentication credential |
| `CLERK_PUBLISHABLE_KEY` | Server Clerk configuration |
| `VITE_CLERK_PUBLISHABLE_KEY` | Browser Clerk configuration |
| `VITE_CLERK_PROXY_URL` | Optional browser Clerk proxy URL |
| `AI_INTEGRATIONS_OPENAI_BASE_URL`, `AI_INTEGRATIONS_OPENAI_API_KEY` | Travel assistant access, set by Replit AI Integrations; the API will not start without them |
| `PRIVATE_OBJECT_DIR` | Private photo storage directory |
| `PUBLIC_OBJECT_SEARCH_PATHS` | Public storage search paths, when those helpers are used |
| `PORT` | Port for each individual service |
| `BASE_PATH` | Website base path; `/` for the main app |
| `API_PROXY_TARGET` | Optional Vite development proxy target for `/api` |

Only publishable browser configuration should use the `VITE_` prefix. Never expose server credentials through it.

### Install and initialize

```bash
pnpm install --frozen-lockfile
pnpm --filter @workspace/db run build

# Apply the schema only to your intended development database.
# Review any proposed database changes before accepting them.
pnpm --filter @workspace/db run push
```

In the configured workspace, use the existing workflows:

- `artifacts/world-map: web`
- `artifacts/api-server: API Server`

There is no root `dev` command. To run the services manually, use separate terminals with the required configuration already available:

```bash
# Terminal 1: API
PORT=8080 pnpm --filter @workspace/api-server run dev

# Terminal 2: frontend, forwarding /api requests to the API
PORT=5173 BASE_PATH=/ API_PROXY_TARGET=http://localhost:8080 \
  pnpm --filter @workspace/world-map run dev
```

The configured artifact router also routes `/s` public shares to the API. The manual Vite proxy above forwards `/api` only. Photo storage relies on the configured Replit storage environment; those services need additional setup outside that environment.

## Development commands

```bash
# Typecheck all workspace packages
pnpm run typecheck

# Build all packages (Vite requires PORT and BASE_PATH)
PORT=5173 BASE_PATH=/ pnpm run build

# API integration tests — use a dedicated test/development database
pnpm --filter @workspace/api-server run test

# Pure comparison calculations
pnpm --filter @workspace/world-map exec tsx --test src/compare/compareModel.test.ts

# Validation of the travel assistant's proposed changes
pnpm --filter @workspace/world-map run test:assistant

# Dependency compatibility checks
pnpm --filter @workspace/world-map run test:dependencies

# Verify Connections remains lazy-loaded
pnpm --filter @workspace/world-map run test:connections-build

# Browser tests — requires Clerk test setup
pnpm --filter @workspace/world-map run test:e2e
```

**Test safety:** integration and authenticated browser tests create, replace, or delete fixture data. Run them only against dedicated test accounts and a non-production database. Do not point them at an account whose travel history you need to preserve.

### Changing the API or database

Use `lib/api-spec/openapi.yaml` as the API contract. After editing it:

```bash
pnpm --filter @workspace/api-spec run codegen
pnpm --filter @workspace/api-client-react exec tsc -b
```

Do not hand-edit files in generated directories. After database schema changes, rebuild `@workspace/db` so downstream packages receive updated declarations. Map-data saves replace the caller’s destination state, so clients must send the complete intended payload, not a partial update.

## Further documentation

See [PROJECT.md](PROJECT.md) for the API route inventory, database structure, authentication flow, synchronization rules, and deployment configuration.

The bundled TCC dataset identifies itself as the January 2022 list; do not assume it reflects subsequent changes to the official list.
