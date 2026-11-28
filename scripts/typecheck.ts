// `npm run typecheck`: tsc over scripts/ (the root tsconfig.json), then over every catalog plugin with its own
// tsconfig.json. Each plugin is its own program, so a page's React and page types never reach a Host module's.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { plugins, root } from './catalog.ts'

const TSC = join(dirname(fileURLToPath(import.meta.resolve('typescript/package.json'))), 'bin', 'tsc')

let failed = false
function run(directory: string): void {
  try {
    execFileSync(process.execPath, [TSC, '-p', directory], { cwd: root, stdio: 'inherit' })
  } catch {
    failed = true
  }
}
run(root)
for (const plugin of plugins()) if (existsSync(join(plugin.directory, 'tsconfig.json'))) run(plugin.directory)
if (failed) process.exit(1)
