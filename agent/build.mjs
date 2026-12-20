import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const out = resolve(cwd, process.argv[2] ?? 'cutroom-agent.cjs')
const result = await build({
  absWorkingDir: cwd,
  entryPoints: ['index.mjs'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  legalComments: 'eof',
  metafile: true,
  write: false,
})
const packages = new Set()
for (const input of Object.keys(result.metafile.inputs)) {
  const folder = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1]
  if (folder) packages.add(folder)
}
const notices = []
for (const folder of [...packages].sort()) {
  const license = await readFile(resolve(cwd, folder, 'LICENSE'), 'utf8')
  notices.push(folder + '\n' + license)
}
await writeFile(
  out,
  result.outputFiles[0].text +
    '\n/* Third party notices\n' +
    notices.join('\n').replaceAll('*/', '* /') +
    '\n*/\n',
  { mode: 0o755 },
)
