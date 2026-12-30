# Testing Paisa

## Requirements

Node.js 22+, Docker running, and `npm ci`. Browser tests use your installed Google Chrome locally
and Playwright's Chromium in CI (`npx playwright install --with-deps chromium`).

Tests create their own throwaway PostgreSQL containers (`paisa-test-*`) from `db/init.sql`.
They never read or write the docker-compose database, and never call a real AI provider.

## Commands

| Command | What it checks |
| --- | --- |
| `npm test` | Unit and API tests |
| `npm run test:coverage` | The same, with coverage in `coverage/` |
| `npm run test:e2e` | Browser tests against the production build (desktop and phone) |
| `npm run test:docker` | Builds the image, runs it, smoke-tests it |
| `npm run test:load` | Latency and response size; `ROWS=20000` to change the ledger size |
| `npm run test:smoke` | Read-only check of a live deployment (set `BASE_URL`) |
| `npm run test:all` | Lint, build, and everything above except smoke |
| `npm run test:audit` | High-severity advisories in production dependencies |
| `npm run test:release` | Release gate: `test:all` and audit |

After each production deploy (PowerShell):

```powershell
$env:BASE_URL = "https://your-domain"
npm.cmd run test:smoke
```

Set `SMOKE_EMAIL` and `SMOKE_PASSWORD` to also check signed-in reads and the cookie flags.
It makes one failed sign-in attempt, which counts toward the login rate limit.

## Layout

- `src/lib/*.test.ts`, `tests/unit/`: parser, importer, totals, browser API client
- `tests/integration/`: auth, every API route, validation, AI fallback, database role, migration, server startup
- `tests/e2e/`: user journeys, import/export, sign-in enforcement, script injection, accessibility, PWA, phone layout
- `tests/deploy/`, `tests/load/`: image, live deployment, performance

Add a test to the matching suite with every defect you fix.

## Open defects

None known. BUG-01 to BUG-20 are fixed and covered by the regular suites.

## Limits and gaps

- `GET /api/transactions` is not paginated. Between 10,000 and 20,000 rows it passes Vercel's
  4.5 MB response limit (20,000 rows is 5.3 MB).
- The login rate limit is held in memory, so on Vercel each function instance counts separately.
- Vercel routing is only verified by running `test:smoke` against a real deployment.
- Not covered: real AI provider behaviour, Firefox and Safari, installing on a physical phone,
  backup and restore, and penetration testing.
