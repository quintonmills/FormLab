import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

const localBlood = resolve(homedir(), '.blood/bin/blood')
const blood = process.env.BLOOD || (existsSync(localBlood) ? localBlood : 'blood')
mkdirSync('public', { recursive: true })
const result = spawnSync(blood, [
  'build', 'biomechanics', '--target', 'wasm32-unknown-unknown',
  '--emit', 'cdylib', '-o', resolve('public/biomechanics.wasm'),
], { cwd: 'src/blood', stdio: 'inherit', env: process.env })
if (result.error) {
  console.error(`Unable to run Blood: ${result.error.message}`)
  process.exit(1)
}
process.exit(result.status ?? 1)
