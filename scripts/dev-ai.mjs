#!/usr/bin/env node
/**
 * Starts the AI service using its virtualenv interpreter, wherever it lives.
 * Keeps `npm run dev` at the repository root working on Windows and POSIX
 * without asking anyone to activate the venv first.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ai = join(root, 'ai')

const candidates = [
  join(ai, '.venv', 'Scripts', 'python.exe'),
  join(ai, '.venv', 'bin', 'python'),
]

const python = candidates.find((candidate) => existsSync(candidate))

if (!python) {
  console.error(
    'No virtualenv found in ai/.venv.\n' +
      'Create one first:\n' +
      '  cd ai && python -m venv .venv\n' +
      '  ./.venv/Scripts/python.exe -m pip install -r requirements.txt   (Windows)\n' +
      '  ./.venv/bin/python -m pip install -r requirements.txt           (macOS/Linux)',
  )
  process.exit(1)
}

const child = spawn(
  python,
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000', '--reload'],
  { cwd: ai, stdio: 'inherit' },
)

child.on('exit', (code) => process.exit(code ?? 0))

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
