import type { TestProject } from 'vitest/node'
import { removeContainer, startDatabase } from './db.mjs'

export default async function setup(project: TestProject) {
  const db = await startDatabase(`paisa-test-api-${process.pid}`)
  project.provide('db', db)
  return () => removeContainer(db.name)
}

declare module 'vitest' {
  interface ProvidedContext { db: { name: string; port: number } }
}
