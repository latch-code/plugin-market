// What the scripts share: the repository root, the catalog and each plugin's manifest and build entries.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)))
export const CATALOG = 'latch.catalog.json'
export const MANIFESTS = ['latch-plugin.json', 'latch-app.json'] as const

export interface Listing {
  name: string
  kind: string
  summary: string
  use: string
  agent: string
  access: string
}

export interface CatalogEntry {
  id: string
  folder: string
  manifest: (typeof MANIFESTS)[number]
  files: string[]
  facets: string[]
  en: Listing
  zh: Listing
}

/** The parts of latch-plugin.json and latch-app.json the scripts read; Latch's own schema is `latch-plugin check`'s. */
export interface Manifest {
  formatVersion: number
  id: string
  version: string
  host?: string[]
  skills?: Array<{ file: string }>
  panels?: Array<{ entry: string }>
  apps?: Array<{ entry: string }>
  services?: Array<{ script: string }>
}

export interface Plugin {
  entry: CatalogEntry
  directory: string
  manifest: Manifest
}

const json = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

export function catalog(): CatalogEntry[] {
  return (json(join(root, CATALOG)) as { plugins: CatalogEntry[] }).plugins
}

export function plugins(): Plugin[] {
  return catalog().map(entry => {
    const directory = join(root, entry.folder)
    return { entry, directory, manifest: json(join(directory, entry.manifest)) as Manifest }
  })
}

const relative = (path: string) => path.replace(/^\.\//u, '')

/** The files a manifest points at, as package paths: the Host rejects a bundle that lacks any of them. */
export function declaredFiles(manifest: Manifest): string[] {
  return [
    ...(manifest.host ?? []),
    ...(manifest.skills ?? []).map(skill => skill.file),
    ...(manifest.panels ?? []).map(panel => panel.entry),
    ...(manifest.apps ?? []).map(app => app.entry),
    ...(manifest.services ?? []).map(service => service.script),
  ].map(relative)
}

export type Platform = 'node' | 'browser'

/**
 * One built module: `lib/<name>.mjs` from `<name>.ts` in the first of SOURCE_DIRS that has it. Host modules and service
 * scripts run in Node, panels in the workbench page. `host/` and `service/` are where `latch-plugin init` puts them.
 */
export interface BuildEntry {
  source: string
  output: string
  platform: Platform
}

export const SOURCE_DIRS = ['src', 'host', 'service'] as const

export function buildEntries(manifest: Manifest, directory: string): BuildEntry[] {
  const entry = (output: string, platform: Platform): BuildEntry => {
    const name = /^lib\/([a-z0-9-]+)\.mjs$/u.exec(relative(output))?.[1]
    if (!name) throw new Error(`${manifest.id}: built entries are lib/<name>.mjs, not ${output}`)
    const source = SOURCE_DIRS.map(dir => `${dir}/${name}.ts`).find(path => existsSync(join(directory, path)))
    if (!source) throw new Error(`${manifest.id}: ${output} needs ${SOURCE_DIRS.map(dir => `${dir}/${name}.ts`).join(' or ')}`)
    return { source, output: `lib/${name}.mjs`, platform }
  }
  return [
    ...(manifest.host ?? []).map(path => entry(path, 'node')),
    ...(manifest.services ?? []).map(service => entry(service.script, 'node')),
    ...(manifest.panels ?? []).map(panel => entry(panel.entry, 'browser')),
  ]
}
