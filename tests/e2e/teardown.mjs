import { removeContainer } from '../helpers/db.mjs'
export default function teardown() { removeContainer('paisa-test-e2e') }
