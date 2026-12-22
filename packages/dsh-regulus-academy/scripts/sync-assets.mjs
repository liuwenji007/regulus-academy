import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
cpSync(resolve(coach, 'triggers.yaml'), resolve(assets, 'triggers.yaml'))
// DSH does not serve the standalone site's /graph directory.
const brushes = Object.fromEntries(
  ['empty_1', 'empty_2', 'empty_3'].map((key) => {
    const png = readFileSync(resolve(pkg, '../../web/public/graph', key + '.png'))
    return [key, 'data:image/png;base64,' + png.toString('base64')]
  }),
)
const css = readFileSync(resolve(pkg, '../../web/src/style.css'), 'utf8')
const embeddedCss = readFileSync(resolve(pkg, 'src/client/embedded.css'), 'utf8')
const visCss = readFileSync(
  resolve(pkg, 'node_modules/vis-network/styles/vis-network.min.css'),
  'utf8',
)
writeFileSync(
  resolve(pkg, 'src/client/product-css.ts'),
  `export const brushes = ${JSON.stringify(brushes)}\nexport const productCss = ${JSON.stringify(`${css}\n${visCss}`)}\nexport const embeddedCss = ${JSON.stringify(embeddedCss)}\n`,
)
