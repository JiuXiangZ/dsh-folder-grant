/**
 * Pack the package into ../_releases/<version>/ without overwriting an
 * existing release.
 *
 *   node scripts/release.mjs
 *
 * Set DSH_PNPM to a pnpm.mjs entry when pnpm is not on PATH.
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'))
const version = manifest.version

if (typeof version !== 'string' || version === '') {
  console.error('release: package.json has no version')
  process.exit(1)
}

const outDir = path.resolve(packageDir, '..', '_releases', version)
if (fs.existsSync(outDir)) {
  console.error(`release: ${version} already exists at ${outDir}; bump the version first`)
  process.exit(1)
}
fs.mkdirSync(outDir, { recursive: true })

const pnpmEntry = process.env.DSH_PNPM
const command = pnpmEntry === undefined ? 'pnpm' : process.execPath
const args = pnpmEntry === undefined
  ? ['pack', '--pack-destination', outDir]
  : [pnpmEntry, 'pack', '--pack-destination', outDir]

execFileSync(command, args, { cwd: packageDir, stdio: 'inherit' })

const tarball = fs.readdirSync(outDir).find(name => name.endsWith('.tgz'))
if (tarball === undefined) {
  console.error(`release: pnpm pack produced no tarball in ${outDir}`)
  process.exit(1)
}
console.log(`release: ${path.join(outDir, tarball)}`)
