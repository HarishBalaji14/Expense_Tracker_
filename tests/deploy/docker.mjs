// Builds the production image, runs it against a fresh database and smoke-tests it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { APP_PASSWORD, OWNER_EMAIL, OWNER_HASH, OWNER_PASSWORD, docker, removeContainer, root, startDatabase } from '../helpers/db.mjs'

const names = { image: 'paisa-test-image', app: 'paisa-test-image-app', db: 'paisa-test-image-db', net: 'paisa-test-net' }
const cleanup = () => {
  removeContainer(names.app); removeContainer(names.db)
  try { docker(['network', 'rm', names.net]) } catch { /* not there */ }
}

let failed = false
try {
  cleanup()
  docker(['build', '-t', names.image, root], { stdio: 'inherit' })
  await startDatabase(names.db)
  docker(['network', 'create', names.net])
  docker(['network', 'connect', names.net, names.db])
  docker(['run', '-d', '--name', names.app, '--network', names.net, '-p', '127.0.0.1::8787',
    '-e', `PGHOST=${names.db}`, '-e', 'PGDATABASE=paisa', '-e', 'PGUSER=paisa_app', '-e', `PGPASSWORD=${APP_PASSWORD}`,
    '-e', `OWNER_EMAIL=${OWNER_EMAIL}`, '-e', `OWNER_PASSWORD_HASH=${OWNER_HASH}`, names.image])
  const url = `http://127.0.0.1:${docker(['port', names.app, '8787/tcp']).trim().split('\n')[0].split(':').at(-1)}`
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`${url}/api/health`)).ok) break } catch { /* starting */ }
    if (i > 100) throw new Error(`App did not become healthy:\n${docker(['logs', names.app])}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }

  assert.equal(docker(['exec', names.app, 'id', '-u']).trim(), '1000', 'runs as non-root')
  assert.equal(docker(['exec', names.app, 'sh', '-c', 'ls -a /app | grep -c "^\\.env" || true']).trim(), '0', 'no .env in image')

  const smoke = spawnSync(process.execPath, ['--test', 'tests/deploy/smoke.mjs'], {
    cwd: root, stdio: 'inherit', env: { ...process.env, BASE_URL: url, SMOKE_EMAIL: OWNER_EMAIL, SMOKE_PASSWORD: OWNER_PASSWORD },
  })
  assert.equal(smoke.status, 0, 'smoke tests')

  const started = Date.now()
  docker(['stop', '-t', '10', names.app])
  assert.ok(Date.now() - started < 8000, 'stops promptly on SIGTERM')
  console.log('Docker image checks passed.')
} catch (error) {
  failed = true
  console.error(error.message)
} finally {
  cleanup()
}
process.exit(failed ? 1 : 0)
