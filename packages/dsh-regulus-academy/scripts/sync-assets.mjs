import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = resolve(here, '..')
const coach = resolve(pkg, '../../regulus-coach')
const assets = resolve(pkg, 'assets')

rmSync(assets, { recursive: true, force: true })
mkdirSync(assets, { recursive: true })
for (const name of ['domains', 'prompts', 'schemas']) {
  cpSync(resolve(coach, name), resolve(assets, name), { recursive: true })
}
