// Runs the large-file timing test (excluded from the normal suite). Extra args pass through, e.g. --project=chromium
import { spawnSync } from 'node:child_process'

const args = ['playwright', 'test', 'e2e/perf.spec.ts', '--workers=1', ...process.argv.slice(2)]
const run = spawnSync('npx', args, { stdio: 'inherit', shell: true, env: { ...process.env, PERF: '1' } })
process.exit(run.status ?? 1)
