import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import bcrypt from 'bcryptjs'

const terminal = createInterface({ input: stdin, output: stdout })
try {
  const password = await terminal.question('Enter a strong owner password (12+ characters): ')
  if (password.length < 12) {
    console.error('Password must be at least 12 characters.')
    process.exitCode = 1
  } else {
    console.log(await bcrypt.hash(password, 12))
  }
} finally {
  terminal.close()
}
