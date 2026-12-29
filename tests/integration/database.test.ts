import path from 'node:path'
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest'
import { APP_PASSWORD, docker, psql, root } from '../helpers/db.mjs'

const db = () => inject('db').name
const asApp = (sql: string) => docker(['exec', '-i', '-e', `PGPASSWORD=${APP_PASSWORD}`, db(), 'psql', '-h', '127.0.0.1', '-v', 'ON_ERROR_STOP=1', '-qtA', '-U', 'paisa_app', '-d', 'paisa'], { input: sql })

describe('restricted application role', () => {
  it.each([
    'DROP TABLE transactions;', 'CREATE TABLE x (id int);', 'ALTER TABLE transactions ADD c int;',
    'TRUNCATE transactions;', 'CREATE ROLE intruder;',
  ])('cannot run %s', (sql) => expect(() => asApp(sql)).toThrow(/permission denied|must be owner/i))

  it('is not a superuser', () => {
    expect(asApp('SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname = current_user;').trim()).toBe('f')
  })

  it('can read and write every application table', () => {
    for (const table of ['app_settings', 'categories', 'import_batches', 'transactions', 'keyword_rules', 'corrections', 'budgets', 'credit_cards', 'app_sessions']) {
      expect(() => asApp(`BEGIN; SELECT * FROM ${table}; DELETE FROM ${table}; ROLLBACK;`), table).not.toThrow()
    }
  })
})

describe('credit card migration', () => {
  const file = '/tmp/cards.sql'

  beforeAll(() => {
    psql(db(), 'CREATE DATABASE cards_upgrade;')
    psql(db(), "CREATE TABLE transactions (item text); INSERT INTO transactions VALUES ('Tea');", { database: 'cards_upgrade' })
    docker(['cp', path.join(root, 'db', 'migrations', '20261229_add_credit_cards.sql'), `${db()}:${file}`])
  })
  afterAll(() => { psql(db(), 'DROP DATABASE cards_upgrade;') })

  it('keeps existing rows, grants the app access, and is safe to run twice', () => {
    const options = { database: 'cards_upgrade' }
    for (let run = 0; run < 2; run += 1) psql(db(), '', { ...options, args: ['-f', file] })
    expect(psql(db(), 'SELECT item, card_id IS NULL FROM transactions;', options).trim()).toBe('Tea|t')
    expect(psql(db(), "SELECT has_table_privilege('paisa_app', 'credit_cards', 'INSERT');", options).trim()).toBe('t')
  })
})

describe('upgrade migration', () => {
  const file = '/tmp/migration.sql'
  const run = () => psql(db(), '', { database: 'upgrade', args: ['-f', file] })

  beforeAll(() => {
    psql(db(), 'CREATE DATABASE upgrade;')
    // A pre-savings schema: the state the migration was written for.
    psql(db(), `
      CREATE TYPE transaction_kind AS ENUM ('income','expense','investment','withdrawal','transfer');
      CREATE TABLE categories (name text UNIQUE, kind transaction_kind NOT NULL DEFAULT 'expense', sort_order int);
      CREATE TABLE transactions (item text, amount numeric, occurred_on date, kind transaction_kind, category_name text);
      INSERT INTO categories (name) VALUES ('Investments'), ('Salary'), ('Food');
      INSERT INTO transactions VALUES
        ('SIP', 5000, '2026-12-05', 'expense', 'Investments'),
        ('Credit Bill', 4000, '2026-12-01', 'income', 'Salary'),
        ('Salary', 90000, '2026-12-01', 'income', 'Salary');
    `, { database: 'upgrade' })
    docker(['cp', path.join(root, 'db', 'migrations', '20261222_add_savings_kind.sql'), `${db()}:${file}`])
  })
  afterAll(() => { psql(db(), 'DROP DATABASE upgrade;') })

  it('reclassifies rows without losing any, and is safe to run twice', () => {
    run()
    run()
    expect(psql(db(), 'SELECT item, kind FROM transactions ORDER BY item;', { database: 'upgrade' }).trim().split('\n'))
      .toEqual(['Credit Bill|transfer', 'SIP|investment', 'Salary|income'])
    expect(psql(db(), "SELECT kind FROM categories WHERE name = 'Savings';", { database: 'upgrade' }).trim()).toBe('savings')
  })
})
