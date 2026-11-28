// `npm run build`: bundles each plugin's <name>.ts (in src/, host/ or service/) into the lib/<name>.mjs its manifest
// names. lib/ is committed: it is what Latch reads from this repository, and `npm run check` fails when it differs from
// a fresh build.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { build } from 'esbuild'
import { buildEntries, plugins, root, type Plugin } from './catalog.ts'

export interface Output {
  /** Relative to the plugin's folder. */
  path: string
  contents: Uint8Array
}

/** The plugin's built modules, in memory. The same options every time, so the bytes depend only on the sources. */
export async function bundle(plugin: Plugin): Promise<Output[]> {
  const outputs: Output[] = []
  for (const entry of buildEntries(plugin.manifest, plugin.directory)) {
    const result = await build({
      absWorkingDir: plugin.directory,
      entryPoints: [entry.source],
      outfile: entry.output,
      bundle: true,
      format: 'esm',
      platform: entry.platform,
      target: entry.platform === 'node' ? 'node22' : 'es2022',
      // Keep the Chinese copy readable in the shipped source instead of \u escapes.
      charset: 'utf8',
      write: false,
      logLevel: 'warning',
    })
    for (const file of result.outputFiles) outputs.push({ path: relative(plugin.directory, file.path).split('\\').join('/'), contents: file.contents })
  }
  return outputs
}

if (import.meta.main) {
  for (const plugin of plugins()) {
    const outputs = await bundle(plugin)
    if (!outputs.length) continue
    rmSync(join(plugin.directory, 'lib'), { recursive: true, force: true })
    for (const output of outputs) {
      const path = join(plugin.directory, output.path)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, output.contents)
      console.log(relative(root, path))
    }
  }
}
