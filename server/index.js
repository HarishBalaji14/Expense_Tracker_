import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import bcrypt from 'bcryptjs'
import express from 'express'
import { rateLimit } from 'express-rate-limit'
import pg from 'pg'

const { Pool } = pg
const app = express()
const port = Number(process.env.PORT || 8787)
const ownerEmail = process.env.OWNER_EMAIL?.trim().toLowerCase()
const passwordHash = process.env.OWNER_PASSWORD_HASH
const sessionTtlMs = 30 * 24 * 60 * 60 * 1000
const sessionCookie = 'paisa_session'
const allowedKinds = new Set(['income', 'expense', 'investment', 'savings', 'withdrawal', 'transfer'])
const allowedPaymentModes = new Set(['cash', 'upi', 'card', 'bank', 'other'])
const dirname = path.dirname(fileURLToPath(import.meta.url))
const clientRoot = path.resolve(dirname, '..', 'dist')

if (!ownerEmail || !/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(passwordHash || '')) {
  throw new Error('Set OWNER_EMAIL and a bcrypt OWNER_PASSWORD_HASH before starting Paisa.')
}

const pool = new Pool({
  ...(process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : {
      host: process.env.PGHOST || '127.0.0.1',
      port: Number(process.env.PGPORT || 5432),
      database: process.env.PGDATABASE || 'paisa',
      user: process.env.PGUSER || 'paisa',
      password: process.env.PGPASSWORD,
    }),
  max: Number(process.env.PGPOOL_MAX || (process.env.VERCEL === '1' ? 3 : 10)),
})

app.disable('x-powered-by')
app.use(express.json({ limit: '5mb' }))
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store')
  next()
})
app.use('/api/session/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' },
}))

function jsonError(res, status, message) {
  return res.status(status).json({ error: message })
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function readCookie(req, name) {
  const prefix = `${name}=`
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))
  return cookie ? cookie.slice(prefix.length) : null
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: sessionTtlMs,
  }
}

function sameOrigin(req, res, next) {
  const origin = req.get('origin')
  if (origin) {
    try {
      if (new URL(origin).host !== req.get('host')) return jsonError(res, 403, 'Cross-origin requests are not allowed.')
    } catch {
      return jsonError(res, 403, 'Cross-origin requests are not allowed.')
    }
  }
  next()
}

async function requireSession(req, res, next) {
  try {
    const token = readCookie(req, sessionCookie)
    if (!token) return jsonError(res, 401, 'Not signed in.')
    const { rows } = await pool.query(
      'SELECT email FROM app_sessions WHERE token_hash = $1 AND expires_at > now()',
      [sha256(token)],
    )
    if (!rows[0] || rows[0].email !== ownerEmail) {
      res.clearCookie(sessionCookie, { ...cookieOptions(), maxAge: undefined })
      return jsonError(res, 401, 'Not signed in.')
    }
    req.owner = { id: 'owner', email: rows[0].email }
    next()
  } catch (error) {
    next(error)
  }
}

function validDate(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
}

function validateTransaction(row) {
  if (!row || typeof row !== 'object') return 'Each transaction must be an object.'
  if (!validDate(row.occurred_on)) return 'Transaction date must be a valid YYYY-MM-DD date.'
  if (typeof row.item !== 'string' || row.item.trim().length < 1 || row.item.trim().length > 160) return 'Item must contain 1 to 160 characters.'
  if (!Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0 || Number(row.amount) > 999999999999) return 'Amount must be a positive number.'
  if (!allowedKinds.has(row.kind)) return 'Transaction kind is invalid.'
  if (row.payment_mode != null && !allowedPaymentModes.has(row.payment_mode)) return 'Payment mode is invalid.'
  if (row.category != null && (typeof row.category !== 'string' || row.category.length > 80)) return 'Category must be 80 characters or fewer.'
  if (row.currency != null && (typeof row.currency !== 'string' || !/^[A-Z]{3}$/.test(row.currency))) return 'Currency must be a three-letter uppercase code.'
  return null
}

function transactionPayload(row, batchId = null) {
  return {
    occurred_on: row.occurred_on,
    item: row.item.trim(),
    amount: Number(row.amount),
    currency: row.currency || 'INR',
    kind: row.kind,
    category_name: row.kind === 'transfer' ? null : row.category || null,
    payment_mode: row.payment_mode || null,
    notes: typeof row.notes === 'string' ? row.notes.slice(0, 1000) : null,
    source: typeof row.source === 'string' ? row.source.slice(0, 40) : 'manual',
    import_batch_id: batchId,
  }
}

async function insertTransactions(client, rows, batchId = null) {
  const payload = rows.map((row) => transactionPayload(row, batchId))
  const { rows: saved } = await client.query(
    `INSERT INTO transactions
      (occurred_on, item, amount, currency, kind, category_name, payment_mode, notes, source, import_batch_id)
     SELECT r.occurred_on, r.item, r.amount, r.currency, r.kind::transaction_kind,
       r.category_name, r.payment_mode::payment_mode, r.notes, r.source, $2::uuid
     FROM jsonb_to_recordset($1::jsonb) AS r(
       occurred_on date, item text, amount numeric, currency text, kind text,
       category_name text, payment_mode text, notes text, source text
     )
     RETURNING id, occurred_on::text, item, amount::float8 AS amount, currency, kind,
       category_name AS category, payment_mode, notes, source, import_batch_id,
       created_at::text`,
    [JSON.stringify(payload), batchId],
  )
  return saved
}

async function inTransaction(action) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await action(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

app.get('/api/health', async (_req, res, next) => {
  try {
    await pool.query('SELECT 1')
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.post('/api/session/login', sameOrigin, async (req, res, next) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : ''
    const password = typeof req.body?.password === 'string' ? req.body.password : ''
    if (email.length > 254 || password.length > 1024) return jsonError(res, 400, 'Email or password is too long.')
    const passwordMatches = password.length > 0 && await bcrypt.compare(password, passwordHash)
    if (!email || email !== ownerEmail || !passwordMatches) return jsonError(res, 401, 'Email or password is incorrect.')

    await pool.query('DELETE FROM app_sessions WHERE expires_at <= now()')
    const previousToken = readCookie(req, sessionCookie)
    if (previousToken) await pool.query('DELETE FROM app_sessions WHERE token_hash = $1', [sha256(previousToken)])
    const token = randomBytes(32).toString('base64url')
    await pool.query(
      'INSERT INTO app_sessions (token_hash, email, expires_at) VALUES ($1, $2, now() + interval \'30 days\')',
      [sha256(token), ownerEmail],
    )
    res.cookie(sessionCookie, token, cookieOptions())
    res.json({ id: 'owner', email: ownerEmail })
  } catch (error) {
    next(error)
  }
})

app.get('/api/session/me', sameOrigin, async (req, res, next) => {
  try {
    const token = readCookie(req, sessionCookie)
    if (!token) return res.json({ user: null })
    const { rows } = await pool.query(
      'SELECT email FROM app_sessions WHERE token_hash = $1 AND expires_at > now()',
      [sha256(token)],
    )
    if (!rows[0] || rows[0].email !== ownerEmail) {
      res.clearCookie(sessionCookie, { ...cookieOptions(), maxAge: undefined })
      return res.json({ user: null })
    }
    res.json({ user: { id: 'owner', email: rows[0].email } })
  } catch (error) {
    next(error)
  }
})

app.post('/api/session/logout', sameOrigin, async (req, res, next) => {
  try {
    const token = readCookie(req, sessionCookie)
    if (token) await pool.query('DELETE FROM app_sessions WHERE token_hash = $1', [sha256(token)])
    res.clearCookie(sessionCookie, { ...cookieOptions(), maxAge: undefined })
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.use('/api', sameOrigin, requireSession)

app.get('/api/transactions', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, occurred_on::text, item, amount::float8 AS amount, currency, kind,
        category_name AS category, payment_mode, notes, source, import_batch_id, created_at::text
       FROM transactions ORDER BY occurred_on DESC, created_at DESC`,
    )
    res.json({ transactions: rows })
  } catch (error) {
    next(error)
  }
})

app.post('/api/transactions', async (req, res, next) => {
  try {
    const rows = req.body?.transactions
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 5000) return jsonError(res, 400, 'Provide between 1 and 5,000 transactions.')
    const invalid = rows.map(validateTransaction).find(Boolean)
    if (invalid) return jsonError(res, 400, invalid)
    res.status(201).json({ transactions: await inTransaction((client) => insertTransactions(client, rows)) })
  } catch (error) {
    next(error)
  }
})

app.put('/api/transactions/:id', async (req, res, next) => {
  try {
    const invalid = validateTransaction(req.body)
    if (invalid) return jsonError(res, 400, invalid)
    const row = transactionPayload(req.body)
    const { rowCount } = await pool.query(
      `UPDATE transactions SET occurred_on=$2, item=$3, amount=$4, currency=$5, kind=$6::transaction_kind,
        category_name=$7, payment_mode=$8::payment_mode, notes=$9
       WHERE id=$1`,
      [req.params.id, row.occurred_on, row.item, row.amount, row.currency, row.kind, row.category_name, row.payment_mode, row.notes],
    )
    if (!rowCount) return jsonError(res, 404, 'Transaction not found.')
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.delete('/api/transactions/:id', async (req, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM transactions WHERE id=$1', [req.params.id])
    if (!rowCount) return jsonError(res, 404, 'Transaction not found.')
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.post('/api/import', async (req, res, next) => {
  try {
    const { filename, rows, sourceTotal } = req.body || {}
    if (typeof filename !== 'string' || filename.trim().length < 1 || filename.length > 255) return jsonError(res, 400, 'Provide a filename of 1 to 255 characters.')
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 5000) return jsonError(res, 400, 'Provide between 1 and 5,000 import rows.')
    const invalid = rows.map(validateTransaction).find(Boolean)
    if (invalid) return jsonError(res, 400, invalid)
    if (sourceTotal != null && (!Number.isFinite(Number(sourceTotal)) || Number(sourceTotal) < 0)) return jsonError(res, 400, 'Source total must be a non-negative number.')

    const result = await inTransaction(async (client) => {
      const importedTotal = rows.reduce((total, row) => total + Number(row.amount), 0)
      const { rows: [batch] } = await client.query(
        `INSERT INTO import_batches (filename, row_count, imported_count, source_total, imported_total)
         VALUES ($1, $2, $2, $3, $4) RETURNING id`,
        [filename.trim(), rows.length, sourceTotal ?? null, importedTotal],
      )
      await insertTransactions(client, rows, batch.id)
      return { imported: rows.length, importedTotal }
    })
    res.status(201).json(result)
  } catch (error) {
    next(error)
  }
})

app.get('/api/corrections', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT original_phrase, normalized_item, item, category_name, kind, payment_mode FROM corrections ORDER BY created_at DESC',
    )
    res.json({ corrections: rows })
  } catch (error) {
    next(error)
  }
})

app.post('/api/corrections', async (req, res, next) => {
  try {
    const row = req.body || {}
    if (typeof row.original_phrase !== 'string' || !row.original_phrase.trim()
      || typeof row.normalized_item !== 'string' || !row.normalized_item.trim()
      || typeof row.item !== 'string' || !row.item.trim()
      || !allowedKinds.has(row.kind)
      || (row.payment_mode != null && !allowedPaymentModes.has(row.payment_mode))) {
      return jsonError(res, 400, 'Correction fields are invalid.')
    }
    await pool.query(
      `INSERT INTO corrections (original_phrase, normalized_item, item, category_name, kind, payment_mode)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (normalized_item) DO UPDATE SET original_phrase=EXCLUDED.original_phrase,
         item=EXCLUDED.item, category_name=EXCLUDED.category_name, kind=EXCLUDED.kind,
         payment_mode=EXCLUDED.payment_mode, created_at=now()`,
      [row.original_phrase.trim().slice(0, 500), row.normalized_item.trim().slice(0, 160), row.item.trim().slice(0, 160), row.category_name || null, row.kind, row.payment_mode || null],
    )
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.get('/api/rules', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT normalized_match, item, category_name, kind, payment_mode FROM keyword_rules WHERE enabled=true ORDER BY priority',
    )
    res.json({ rules: rows })
  } catch (error) {
    next(error)
  }
})

app.post('/api/rules', async (req, res, next) => {
  try {
    const row = req.body || {}
    if (typeof row.phrase !== 'string' || !row.phrase.trim()
      || typeof row.normalized_match !== 'string' || !row.normalized_match.trim()
      || typeof row.item !== 'string' || !row.item.trim()
      || typeof row.category_name !== 'string' || !row.category_name.trim()
      || !allowedKinds.has(row.kind)) return jsonError(res, 400, 'Keyword rule fields are invalid.')
    await pool.query(
      `INSERT INTO keyword_rules (phrase, normalized_match, item, category_name, kind)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (normalized_match) DO UPDATE SET phrase=EXCLUDED.phrase, item=EXCLUDED.item,
         category_name=EXCLUDED.category_name, kind=EXCLUDED.kind, enabled=true`,
      [row.phrase.trim().slice(0, 500), row.normalized_match.trim().slice(0, 160), row.item.trim().slice(0, 160), row.category_name.trim().slice(0, 80), row.kind],
    )
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.get('/api/categories', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT name FROM categories WHERE active=true ORDER BY sort_order, name')
    res.json({ categories: rows.map((row) => row.name) })
  } catch (error) {
    next(error)
  }
})

app.post('/api/categories', async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : ''
    if (!name || name.length > 80) return jsonError(res, 400, 'Category name must contain 1 to 80 characters.')
    await pool.query(
      'INSERT INTO categories (name, sort_order) VALUES ($1, COALESCE((SELECT max(sort_order) + 1 FROM categories), 1))',
      [name],
    )
    res.status(201).json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.post('/api/categories/rename', async (req, res, next) => {
  const oldName = typeof req.body?.oldName === 'string' ? req.body.oldName.trim() : ''
  const newName = typeof req.body?.newName === 'string' ? req.body.newName.trim() : ''
  if (!oldName || !newName || newName.length > 80) return jsonError(res, 400, 'Category names must contain 1 to 80 characters.')
  try {
    const renamed = await inTransaction(async (client) => {
      const { rowCount } = await client.query('UPDATE categories SET name=$2 WHERE name=$1 AND active=true', [oldName, newName])
      if (!rowCount) return false
      await client.query('UPDATE transactions SET category_name=$2 WHERE category_name=$1', [oldName, newName])
      await client.query('UPDATE budgets SET category_name=$2 WHERE category_name=$1', [oldName, newName])
      await client.query('UPDATE keyword_rules SET category_name=$2 WHERE category_name=$1', [oldName, newName])
      await client.query('UPDATE corrections SET category_name=$2 WHERE category_name=$1', [oldName, newName])
      return true
    })
    if (!renamed) return jsonError(res, 404, 'Category not found.')
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.get('/api/budgets', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT category_name, period_type, amount::float8 AS amount FROM budgets ORDER BY period_type, category_name')
    res.json({ budgets: rows })
  } catch (error) {
    next(error)
  }
})

app.put('/api/budgets', async (req, res, next) => {
  try {
    const { category_name, period_type, amount } = req.body || {}
    if (typeof category_name !== 'string' || !category_name.trim() || category_name.length > 80
      || !['calendar_month', 'salary_cycle'].includes(period_type)
      || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return jsonError(res, 400, 'Budget fields are invalid.')
    await pool.query(
      `INSERT INTO budgets (category_name, period_type, amount) VALUES ($1, $2, $3)
       ON CONFLICT (category_name, period_type) DO UPDATE SET amount=EXCLUDED.amount`,
      [category_name.trim(), period_type, Number(amount)],
    )
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.get('/api/settings', async (_req, res, next) => {
  try {
    const { rows: [settings] } = await pool.query('SELECT salary_cycle_start_day FROM app_settings WHERE id=1')
    res.json({ salary_cycle_start_day: settings.salary_cycle_start_day })
  } catch (error) {
    next(error)
  }
})

app.put('/api/settings', async (req, res, next) => {
  try {
    const day = Number(req.body?.salary_cycle_start_day)
    if (!Number.isInteger(day) || day < 1 || day > 28) return jsonError(res, 400, 'Salary cycle start day must be between 1 and 28.')
    await pool.query('UPDATE app_settings SET salary_cycle_start_day=$1, updated_at=now() WHERE id=1', [day])
    res.json({ ok: true })
  } catch (error) {
    next(error)
  }
})

app.post('/api/summary', async (req, res, next) => {
  try {
    const { startDate, endDate } = req.body || {}
    if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) return jsonError(res, 400, 'Summary date range is invalid.')
    const { rows } = await pool.query(
      `SELECT kind, COALESCE(category_name, 'Uncategorized') AS category_name,
        sum(amount)::float8 AS total, count(*)::integer AS transaction_count
       FROM transactions WHERE occurred_on BETWEEN $1 AND $2
       GROUP BY kind, category_name ORDER BY kind, category_name`,
      [startDate, endDate],
    )
    res.json({ summary: rows })
  } catch (error) {
    next(error)
  }
})

app.post('/api/parse', async (req, res, next) => {
  const { GROQ_API_KEY, AI_BASE_URL = 'https://api.groq.com/openai/v1', AI_MODEL = 'openai/gpt-oss-20b' } = process.env
  const phrase = typeof req.body?.phrase === 'string' ? req.body.phrase.trim() : ''
  if (!phrase || phrase.length > 500) return jsonError(res, 400, 'Phrase must contain 1 to 500 characters.')
  if (!GROQ_API_KEY) return jsonError(res, 503, 'AI is not configured. Complete the entry manually.')
  const categories = Array.isArray(req.body?.categories)
    ? req.body.categories.filter((value) => typeof value === 'string').slice(0, 60)
    : []
  try {
    const upstream = await fetch(`${AI_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${GROQ_API_KEY}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model: AI_MODEL,
        temperature: 0,
        max_tokens: 180,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Classify an Indian personal finance phrase. Return JSON only with item, category, kind, payment_mode. Allowed categories: ${JSON.stringify(categories)}. Kinds: income, expense, investment, savings, withdrawal, transfer. Payment modes: cash, upi, card, bank, other, or null. Do not output an amount or date. Never invent missing details; use null for unknown category or payment mode. Translate Tamil words transliterated into English when possible. A card purchase is expense; card bill repayment is transfer; money explicitly set aside as savings is savings.`,
          },
          { role: 'user', content: phrase },
        ],
      }),
    })
    if (!upstream.ok) return jsonError(res, 503, `AI provider returned status ${upstream.status}. Complete the entry manually.`)
    const result = await upstream.json()
    const content = result.choices?.[0]?.message?.content
    if (!content) return jsonError(res, 503, 'AI provider returned no classification. Complete the entry manually.')
    const parsed = JSON.parse(content)
    res.json({
      item: typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim().slice(0, 160) : null,
      category: typeof parsed.category === 'string' && categories.includes(parsed.category) ? parsed.category : null,
      kind: allowedKinds.has(parsed.kind) ? parsed.kind : null,
      payment_mode: allowedPaymentModes.has(parsed.payment_mode) ? parsed.payment_mode : null,
    })
  } catch (error) {
    if (error instanceof SyntaxError) return jsonError(res, 503, 'AI provider returned invalid classification. Complete the entry manually.')
    if (error instanceof TypeError || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return jsonError(res, 503, 'AI provider is unavailable. Complete the entry manually.')
    }
    next(error)
  }
})

app.use('/api', (_req, res) => jsonError(res, 404, 'API endpoint not found.'))
if (process.env.VERCEL !== '1') {
  app.use(express.static(clientRoot, { index: false, maxAge: '1d' }))
  app.get('*path', (req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next()
    res.sendFile(path.join(clientRoot, 'index.html'))
  })
}

app.use((error, _req, res, _next) => {
  if (error?.code === '23505') return jsonError(res, 409, 'That value already exists.')
  if (error?.code === '23514' || error?.code === '22P02') return jsonError(res, 400, 'A submitted value is invalid.')
  console.error('Paisa API error:', error)
  jsonError(res, 500, 'The server could not complete this request.')
})

export default app

if (process.env.VERCEL !== '1') {
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Paisa listening on port ${port}`)
  })

  async function shutdown() {
    server.close()
    await pool.end()
  }

  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
