// `npm run check`: `latch-plugin check` on every plugin (Latch's own rules), then what only this repository knows: the
// catalog entries, the README tables, which files a plugin folder may hold, and that lib/ is what the build gives.
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { bundle } from './build.ts'
import { CATALOG, declaredFiles, MANIFESTS, plugins, root, type CatalogEntry, type Manifest, type Plugin } from './catalog.ts'

const run = promisify(execFile)
const CLI = fileURLToPath(import.meta.resolve('@latch-code/plugin-cli/latch-plugin.mjs'))
const FACETS = ['skill', 'tool', 'panel', 'app']
const LISTING_FIELDS = ['name', 'kind', 'summary', 'use', 'agent', 'access']
const ENTRY_FIELDS = ['id', 'folder', 'manifest', 'files', 'facets', 'en', 'zh']
/** The page source kinds Latch reads from a page package's src/ (the Host's PAGE_FILE). */
const PAGE_FILE = /\.(?:tsx?|js|css|png|webp)$/u
/** Not shipped, but part of a plugin's project: its sources and tests are built, type-checked and run here. */
const PROJECT_FILE = /^(?:package\.json|tsconfig\.json|src\/latch-plugin\.d\.ts|(?:src|host|service)\/[a-z0-9/-]+\.ts|test\/[a-z0-9-]+\.test\.ts)$/u
/** Never read: installed packages, `npm run pack` output and the Git directory. */
const SKIP = new Set(['.git', 'node_modules', 'releases'])
const IGNORED = new Set(['.DS_Store'])
// Assembled so that this file does not contain the word it looks for.
const MISSPELLING = ['cate', 'log'].join('')
const problems: string[] = []

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const posix = (path: string) => path.split(sep).join('/')

function walk(directory: string, visit: (path: string) => void): void {
  for (const name of readdirSync(directory).toSorted()) {
    if (SKIP.has(name) || IGNORED.has(name)) continue
    const path = join(directory, name)
    if (lstatSync(path).isDirectory()) walk(path, visit)
    else visit(path)
  }
}

/** What Latch adds for a page package: every page source under src/. */
function pageFiles(plugin: Plugin): string[] {
  const files: string[] = []
  const src = join(plugin.directory, 'src')
  if (existsSync(src)) walk(src, path => PAGE_FILE.test(path) && files.push(posix(relative(plugin.directory, path))))
  return files
}

function checkEntry(entry: CatalogEntry, manifest: Manifest, plugin: Plugin): void {
  const id = entry.id
  const unknown = Object.keys(entry).filter(key => !ENTRY_FIELDS.includes(key))
  if (unknown.length) problems.push(`${id}: unknown catalog fields ${unknown.join(', ')}`)
  if (!/^[a-z0-9-]{1,64}$/u.test(id)) problems.push(`${id}: an id is lowercase letters, digits and hyphens`)
  if (entry.folder !== `plugins/${id}`) problems.push(`${id}: folder must be plugins/${id}`)
  if (!MANIFESTS.includes(entry.manifest)) problems.push(`${id}: manifest must be ${MANIFESTS.join(' or ')}`)
  if (manifest.id !== id) problems.push(`${id}: ${entry.manifest} has the id ${manifest.id}`)
  const { facets } = entry
  if (!Array.isArray(facets) || !facets.length || new Set(facets).size !== facets.length || !facets.every(facet => FACETS.includes(facet)))
    problems.push(`${id}: facets must be unique values from ${FACETS.join(', ')}`)
  for (const lang of ['en', 'zh'] as const) {
    const listing: unknown = entry[lang]
    if (!record(listing)) {
      problems.push(`${id}: the ${lang} listing is missing`)
      continue
    }
    const extra = Object.keys(listing).filter(key => !LISTING_FIELDS.includes(key))
    if (extra.length) problems.push(`${id}: unknown ${lang} listing fields ${extra.join(', ')}`)
    const empty = LISTING_FIELDS.filter(key => typeof listing[key] !== 'string' || !listing[key].trim())
    if (empty.length) problems.push(`${id}: the ${lang} listing needs non-empty ${empty.join(', ')}`)
  }
  // The catalog lists exactly the files Latch needs; a folder entry ships nothing else.
  const needed = new Set([...declaredFiles(manifest), ...(entry.manifest === 'latch-app.json' ? pageFiles(plugin) : [])])
  const listed = new Set(entry.files)
  const missing = [...needed].filter(file => !listed.has(file)),
    extra = [...listed].filter(file => !needed.has(file))
  if (missing.length) problems.push(`${id}: files must list ${missing.join(', ')}`)
  if (extra.length) problems.push(`${id}: files lists ${extra.join(', ')}, which the manifest does not need`)
  if (listed.size !== entry.files.length) problems.push(`${id}: files lists a path twice`)
  const project: unknown = JSON.parse(readFileSync(join(plugin.directory, 'package.json'), 'utf8'))
  if (!record(project) || project.name !== `latch-plugin-${id}` || project.private !== true)
    problems.push(`${id}: package.json must be private and named latch-plugin-${id}`)
}

async function latchPluginCheck(plugin: Plugin): Promise<void> {
  try {
    const { stdout, stderr } = await run(process.execPath, [CLI, 'check', plugin.directory])
    console.log(stdout.trim())
    // A passing check still warns on standard error, for example when src/latch-plugin.d.ts no longer matches the manifest.
    if (stderr.trim()) console.error(stderr.trim())
  } catch (error) {
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string }
    problems.push(`${plugin.entry.id}: latch-plugin check failed\n${`${stdout}${stderr}`.trim()}`)
  }
}

/** lib/ holds exactly the modules a fresh build writes, byte for byte. */
async function checkLib(plugin: Plugin): Promise<void> {
  const built = new Map((await bundle(plugin)).map(output => [output.path, Buffer.from(output.contents)]))
  const lib = join(plugin.directory, 'lib')
  const present: string[] = []
  if (existsSync(lib)) walk(lib, path => present.push(posix(relative(plugin.directory, path))))
  for (const path of present) if (!built.has(path)) problems.push(`${plugin.entry.id}: ${path} is not built from the sources; delete it`)
  for (const [path, contents] of built) {
    const file = join(plugin.directory, path)
    if (!existsSync(file) || !readFileSync(file).equals(contents)) problems.push(`${plugin.entry.id}: ${path} is out of date; run npm run build`)
  }
}

const all = plugins()
const seen = new Set<string>()
for (const plugin of all) {
  if (seen.has(plugin.entry.id)) problems.push(`${CATALOG}: ${plugin.entry.id} is listed twice`)
  seen.add(plugin.entry.id)
  checkEntry(plugin.entry, plugin.manifest, plugin)
  await latchPluginCheck(plugin)
  await checkLib(plugin)
}

// Each README lists exactly the catalog's plugins, with the versions in their manifests.
for (const readme of ['README.md', 'README.zh-CN.md']) {
  const rows = new Map<string, { version: string | undefined; link: string }>()
  for (const line of readFileSync(join(root, readme), 'utf8').split('\n')) {
    const cells = line.trim().startsWith('|') ? line.trim().slice(1, -1).split('|').map(cell => cell.trim()) : []
    const id = /^`([a-z0-9-]+)`$/u.exec(cells[1] ?? '')?.[1]
    if (!id) continue
    if (rows.has(id)) problems.push(`${readme}: ${id} is listed twice`)
    rows.set(id, { version: cells[2], link: cells[0] ?? '' })
  }
  for (const { entry, manifest } of all) {
    const row = rows.get(entry.id)
    if (!row) problems.push(`${readme}: ${entry.id} is missing from the plugin table`)
    else {
      if (row.version !== manifest.version) problems.push(`${readme}: ${entry.id} shows ${row.version}, the manifest has ${manifest.version}`)
      if (!row.link.includes(`](${entry.folder}/)`)) problems.push(`${readme}: ${entry.id} should link to ${entry.folder}/`)
    }
  }
  for (const id of rows.keys()) if (!seen.has(id)) problems.push(`${readme}: ${id} is not in the catalog`)
}

// Everything under plugins/ belongs to a catalog plugin: it ships in the bundle or is part of the plugin's project.
// `npm run typecheck` reads each plugin's own tsconfig.json, so a plugin with TypeScript sources or tests needs one.
const untyped = new Set<string>()
walk(join(root, 'plugins'), path => {
  const file = posix(relative(root, path))
  const plugin = all.find(item => file.startsWith(`${item.entry.folder}/`))
  if (!plugin) return void problems.push(`${file} is not in a catalog plugin folder`)
  const inside = file.slice(plugin.entry.folder.length + 1)
  const shipped = inside === plugin.entry.manifest || plugin.entry.files.includes(inside)
  if (!shipped && !PROJECT_FILE.test(inside))
    problems.push(`${file} is neither shipped in ${plugin.entry.id} nor a source, test, package.json or tsconfig.json`)
  if (!shipped && /\.tsx?$/u.test(inside) && !existsSync(join(plugin.directory, 'tsconfig.json'))) untyped.add(plugin.entry.id)
})
for (const id of untyped) problems.push(`${id}: has TypeScript sources or tests but no tsconfig.json for npm run typecheck`)

// The catalog name is spelled one way everywhere.
walk(root, path => {
  const file = posix(relative(root, path))
  if (file.toLowerCase().includes(MISSPELLING)) problems.push(`${file}: the file name contains "${MISSPELLING}"`)
  else if (!file.endsWith('.tgz') && readFileSync(path, 'utf8').toLowerCase().includes(MISSPELLING))
    problems.push(`${file} contains "${MISSPELLING}"`)
})

if (problems.length) {
  for (const problem of problems) console.error(problem)
  process.exit(1)
}
console.log(`${all.length} plugins pass latch-plugin check; the catalog, README tables, plugin folders and lib/ are consistent.`)
