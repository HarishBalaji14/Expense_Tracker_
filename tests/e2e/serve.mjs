// Fresh database + the production build served by the real server.
import { existsSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { appEnv, root, startDatabase } from '../helpers/db.mjs'

execSync('npm run build', { cwd: root, stdio: 'inherit' })
if (!existsSync(`${root}/dist/index.html`)) throw new Error('Build produced no dist/index.html')
const db = await startDatabase('paisa-test-e2e')
Object.assign(process.env, appEnv(db.port, { VERCEL: '' }))
await import('../../server/index.js')
