# Paisa - Personal Expense Tracker

A single-owner, installable PWA for tracking INR expenses. The browser app is React, TypeScript, Vite, Tailwind CSS, Apache ECharts, `react-pivottable`, and ExcelJS. A same-origin Express API handles authentication, AI requests, and database operations. PostgreSQL stores the ledger and settings. Docker Compose runs the app and database; Supabase and Cloudflare Pages are not used.

## Plan and schema

The app keeps the existing entry, import, dashboard, charts, pivot, and reporting experience. Data is synchronized by reading and writing to the PostgreSQL instance behind the API. AI classification is optional; the Groq-compatible provider and model are server environment settings, and manual entry continues to work without them.

`db/init.sql` initializes a new PostgreSQL database:

- `app_settings`: singleton settings, including the salary-cycle start day and Asia/Kolkata/INR defaults.
- `categories`: editable categories, including the requested starter set.
- `transactions`: date, item, amount, kind, category, payment mode, notes, and optional import batch. Income, expenses, investments, savings, withdrawals, and transfers remain distinct.
- `keyword_rules` and `corrections`: saved phrase rules and learned corrections.
- `budgets`: category and salary-cycle/month budgets.
- `import_batches`: source filename and imported/source-total reconciliation metadata.
- `app_sessions`: hashes of random, expiring authentication tokens. Raw tokens are only held in HttpOnly browser cookies.

PostgreSQL is published only on the host loopback address for optional local Vite development, not to other machines or the internet. All ledger operations go through the authenticated API using a restricted database role. The API only accepts the configured owner email and a bcrypt password hash.

## Run locally with Docker

Requirements: Docker Desktop (or Docker Engine with the Compose plugin) and Node.js 22+ for the password setup helper.

1. Copy `.env.example` to `.env`.
2. Set both `POSTGRES_PASSWORD` and `APP_DB_PASSWORD` to separate, long random passwords. On Windows PowerShell, generate each with:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```

3. Set `OWNER_EMAIL` to your email.
4. Generate the bcrypt password hash. From the project directory, run:

   ```powershell
   npm.cmd ci
   npm.cmd run password:hash
   ```

   Enter a strong password of at least 12 characters. Copy the printed hash into `OWNER_PASSWORD_HASH` in `.env`, surrounded by single quotes (bcrypt hashes contain `$`, which Compose would otherwise treat as interpolation). For example: `OWNER_PASSWORD_HASH='$2b$12$...hash...'`. Do not put the password itself in `.env`.
5. Start the app and database:

   ```powershell
   docker compose up --build -d
   docker compose ps
   ```

   Wait until both the database and app show as healthy. The first run builds the PWA and initializes an empty database.
6. Open [http://localhost:8787](http://localhost:8787) and sign in using `OWNER_EMAIL` and the password you entered in step 4.

To stop the app while preserving data, run `docker compose down`. The named PostgreSQL volume persists across container rebuilds and restarts. Do not use `docker compose down -v` unless you deliberately want to permanently delete the database volume.

## Deploy to Vercel

The Vercel setup serves the Vite build as static assets and maps API requests to Express serverless functions. `api/[...path].js` handles single-segment API paths; explicit function entrypoints cover nested session, category rename, and transaction-by-ID routes. It requires an external PostgreSQL database; Vercel does not run this repository's Compose database or preserve data in a function's local filesystem. Use the database provider's pooled connection string where available and ensure it requires TLS.

1. In Vercel, open the existing project and confirm its Root Directory is the repository root. The included `vercel.json` sets `npm run build` and `dist` as the output directory.
2. Provision PostgreSQL with a provider such as Neon or another managed PostgreSQL service. Do not use a local Docker database URL or an ephemeral file database.
3. Initialize the hosted database from this repository's root using an administrative connection string and a separate strong password for the restricted application role. In PowerShell, set the passwords in the current terminal session and run:

   ```powershell
   $env:APP_DB_PASSWORD = "use-a-unique-long-random-password"
   $env:DATABASE_URL = "postgresql://admin-user:admin-password@db-host/database?sslmode=require"
   psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f .\db\init.sql
   Remove-Item Env:APP_DB_PASSWORD
   Remove-Item Env:DATABASE_URL
   ```

   This executes the schema and creates `paisa_app`; it does not copy data from your local Docker database. Keep the administrative URL private. If your provider does not allow creating roles, follow its instructions to create a least-privileged app role and apply the schema/grants using the provider's SQL console.
4. In Vercel Project Settings → Environment Variables, set:
   - `DATABASE_URL`: the TLS-enabled connection URL for the database role the app should use (`paisa_app` when initialization above succeeds). Prefer the provider's pooled URL for serverless deployments.
   - `OWNER_EMAIL`: your sign-in email.
   - `OWNER_PASSWORD_HASH`: a bcrypt hash, not your plain password. Generate it locally with `npm.cmd ci` and `npm.cmd run password:hash`; enter a strong password when prompted and paste only the printed hash into Vercel.
   - `COOKIE_SECURE`: `true`.
   - Optional AI settings: `GROQ_API_KEY`, `AI_BASE_URL`, and `AI_MODEL`.
5. Add the variables to the Vercel Production environment (and Preview only if needed), save, and redeploy. Never use a `VITE_` prefix for secrets.
6. Verify `https://<your-domain>/api/health` returns `{"ok":true}`, then sign in and create a test entry. Reload and verify it remains. The local Docker data remains separate unless you explicitly migrate/restore a backup into the hosted database.

Vercel Functions can scale to multiple instances, so use a serverless-friendly pooled PostgreSQL connection URL and keep the database provider's connection limits in mind. Enable managed backups before storing important financial data. Vercel and database provider plan limits/pricing can change; confirm current terms before relying on a free tier.

## Development without the production image

Complete the `.env` setup above and start PostgreSQL with `docker compose up -d db`. In two PowerShell windows:

```powershell
npm.cmd run dev:api
```

```powershell
npm.cmd run dev
```

Open the Vite URL printed in the second window. Vite proxies `/api` requests to the local API on port 8787. Run `npm.cmd test`, `npm.cmd run lint`, and `npm.cmd run build` to validate changes.

## Access from another device

By default, the app port is bound only to `127.0.0.1` for safer local testing. For phone/laptop access, run the app on a machine that stays online and put it behind an HTTPS reverse proxy or private VPN/tunnel. Configure that service to forward to port 8787, change the Compose port binding to make the app reachable from the proxy, and set `COOKIE_SECURE=true` in `.env` before restarting. Do not expose port 5432 to the internet. Use HTTPS rather than sending the password or session cookie over a public or untrusted network.

The app and database are self-hosted: cross-device sync works only while your server and network are available. Hosting provider charges, if any, depend on where you run Docker. A custom domain and hosted server are optional and may cost money. A local `localhost` install is suitable for development but cannot sync to other devices when the host is offline.

## Optional AI

AI is disabled if `GROQ_API_KEY` is blank. To enable classification, set a Groq API key in `.env`, then recreate the app container:

```powershell
docker compose up -d --force-recreate app
```

`AI_BASE_URL` and `AI_MODEL` can point to another OpenAI-compatible provider/model. Keep all provider keys in `.env` on the server; none use a `VITE_` variable or are sent to the browser. The AI receives only unknown entry phrases and never receives transaction history or totals. Check your provider's current free-tier quotas and payment requirements; if it is unavailable, manual entry still works.

## Backups

Back up the database regularly. From Command Prompt:

```cmd
docker compose exec -T db pg_dump -U paisa_admin paisa > paisa-backup.sql
```

Restore into a separately prepared database after stopping the app. A backup should be stored somewhere other than the Docker host. CSV/Excel exports from the Transactions page are also available for portable copies.

## Usage checks

1. Enter `tea for 25`; verify the suggested category and amount in the editable preview before saving.
2. Add a card purchase and a `card bill 5000` transfer; verify the bill is not counted as spending a second time.
3. Add income, investment, and withdrawal records; verify their totals stay separate.
4. Import an Excel workbook or CSV; common category aliases (such as tea, essentials, lifestyle, petrol, and rent) map automatically. Rows with a missing item, invalid amount, or unmapped category are highlighted when importing is attempted; transfers do not require a category. Review the source-total reconciliation before confirming.
5. In Analysis, use the range selector for the current month, the last 2–3 months, or all history. Type, category, and date filters update the KPIs, charts, heatmap, and pivot; the monthly comparison and pattern insights remain available for context.
6. On Transactions, the default view is current-month expenses, newest first. Choose all transactions or use the labeled filters to narrow by occurred/created date, item, amount, type, category, payment mode, currency, source, notes, transaction ID, and import batch. Edit rows in place, or clear filters to see the full ledger.
7. Use **Add salary** from any page to record income for a selected month; saving again for a month updates the existing salary entry instead of double-counting it. If no income was imported or recorded for the current month, the Overview also offers a dismissible salary reminder.
8. The overview combines investments and savings into one KPI. Analysis includes a Sunday-to-Saturday aligned daily spending heatmap, month trend, and a pivot table with transaction drill-down.
9. For an existing Docker database, apply the schema/data migration once before running the updated app:

   ```powershell
   Get-Content -Raw .\db\migrations\20261222_add_savings_kind.sql | docker compose exec -T db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -v ON_ERROR_STOP=1 -U paisa_admin -d paisa -f -'
   ```

   It adds Savings, corrects the category kinds, and reclassifies the two identified credit-card bill entries as transfers; it does not delete data. New databases already include the Savings kind in `db/init.sql`.

   **Credit cards** need one more migration on an existing database, applied **before** running the updated app (without it, transactions will not load):

   ```powershell
   Get-Content -Raw .\db\migrations\20261229_add_credit_cards.sql | docker compose exec -T db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -v ON_ERROR_STOP=1 -U paisa_admin -d paisa -f -'
   ```

   For a hosted database such as Neon, run the same file in its SQL editor before deploying. If the app connects as a role other than `paisa_app` that does not own the tables, grant it access to `credit_cards`. The migration is safe to run more than once.
10. Open the same HTTPS URL on another device and sign in with the owner account to verify database sync.
11. Install the PWA from the browser's install/Add to Home Screen control. Installation on a phone requires HTTPS (except localhost on the same device).

## Security notes

- Keep `.env` private; it is ignored by Git and excluded from the Docker build context.
- Use a unique PostgreSQL password and a strong owner password. Only the bcrypt hash is configured in the app.
- PostgreSQL is published only on the host loopback address for optional local Vite development; it is not reachable from other machines or the internet. The API connects as restricted role `paisa_app`; its administrator password is not passed to the app container.
- Sessions use random tokens in HttpOnly, SameSite=Strict cookies; the database stores only token hashes and expiration times.
- Use an HTTPS reverse proxy and set `COOKIE_SECURE=true` whenever the app is reachable beyond local development.
- Do not share the database backup or `.env`; backups contain personal financial data and credentials.

## Notes

- `server/index.js` serves the production PWA and the owner-authenticated API from the same origin.
- `db/init.sql` runs automatically only when PostgreSQL initializes a new empty volume. It creates a restricted `paisa_app` role for the API, separate from the database administrator. Editing this file later does not modify an existing database; apply any future schema changes as SQL migrations.
- The initial setup creates a new database. Existing browser-local entries or data from another database are not copied automatically; export them from the old source and use the app's import preview.
- npm reports dependency audit advisories after install; review them before exposing the app publicly. Do not run `npm audit fix --force` blindly.
