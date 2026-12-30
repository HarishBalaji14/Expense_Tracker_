// Disposable PostgreSQL for tests, built from the real db/init.sql.
// Never touches the docker-compose database or its volume.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const IMAGE = 'postgres:17-alpine'
export const ADMIN_PASSWORD = 'test-admin-password'
export const APP_PASSWORD = 'test-app-password'
export const OWNER_EMAIL = 'owner@test.local'
export const OWNER_PASSWORD = 'correct-horse-battery-staple'
// bcrypt hash of OWNER_PASSWORD (cost 4 keeps the tests fast)
export const OWNER_HASH = '$2b$04$vUj6Jj4xQ5VV9cvkqqRbqecRchvTgk/.9pNYFRi2LdWvsjWO1JXx6'

export function docker(args, options = {}) {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...options })
}

export function psql(container, sql, { database = 'paisa', args = [] } = {}) {
  return docker(['exec', '-i', container, 'psql', '-v', 'ON_ERROR_STOP=1', '-qtA', '-U', 'paisa_admin', '-d', database, ...args], { input: sql })
}

export function removeContainer(name) {
  try { docker(['rm', '-f', '-v', name]) } catch { /* already gone */ }
}

export async function startDatabase(name, { init = true, database = 'paisa' } = {}) {
  removeContainer(name)
  docker(['run', '-d', '--name', name, '--label', 'paisa-test=1',
    '-e', `POSTGRES_DB=${database}`, '-e', 'POSTGRES_USER=paisa_admin',
    '-e', `POSTGRES_PASSWORD=${ADMIN_PASSWORD}`, '-e', `APP_DB_PASSWORD=${APP_PASSWORD}`,
    '-p', '127.0.0.1::5432', IMAGE])
  // The image starts a temporary socket-only server first; wait for the TCP one.
  const deadline = Date.now() + 60_000
  for (;;) {
    try { docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'paisa_admin', '-d', database]); break }
    catch (error) {
      if (Date.now() > deadline) throw new Error(`Test database did not start: ${error.message}`)
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
  if (init) {
    docker(['cp', path.join(root, 'db', 'init.sql'), `${name}:/tmp/init.sql`])
    psql(name, '', { database, args: ['-f', '/tmp/init.sql'] })
  }
  const port = Number(docker(['port', name, '5432/tcp']).trim().split('\n')[0].split(':').at(-1))
  return { name, port }
}

const TABLES = 'transactions, import_batches, keyword_rules, corrections, budgets, categories, credit_cards'

/** Put ledger data back to a fresh install. Sessions are kept so sign-ins survive. */
export function resetData(container) {
  psql(container, `
    TRUNCATE ${TABLES};
    INSERT INTO categories (name, sort_order, kind) VALUES
      ('Food',1,'expense'),('Household',2,'expense'),('Family transfers',3,'expense'),('Rent and utilities',4,'expense'),
      ('Personal',5,'expense'),('Gifts',6,'expense'),('Travel',7,'expense'),('Vehicle',8,'expense'),
      ('Subscriptions',9,'expense'),('Giving',10,'expense'),('Investments',11,'investment'),('Savings',12,'savings'),
      ('Debt and EMI',13,'expense'),('Salary',14,'income'),('Other income',15,'income');
    UPDATE app_settings SET salary_cycle_start_day = 1;
  `)
}

export function appEnv(port, extra = {}) {
  return {
    OWNER_EMAIL,
    OWNER_PASSWORD_HASH: OWNER_HASH,
    PGHOST: '127.0.0.1',
    PGPORT: String(port),
    PGDATABASE: 'paisa',
    PGUSER: 'paisa_app',
    PGPASSWORD: APP_PASSWORD,
    DATABASE_URL: '',
    COOKIE_SECURE: 'false',
    GROQ_API_KEY: '',
    ...extra,
  }
}
