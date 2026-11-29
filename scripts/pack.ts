// `npm run pack`: `latch-plugin pack` for every plugin, into plugins/<id>/releases/ (not committed): the bundle that
// 「导入文件…」 reads and the npm package directory, with the bundle's SHA-256.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { plugins, root } from './catalog.ts'

const CLI = fileURLToPath(import.meta.resolve('@latch-code/plugin-cli/latch-plugin.mjs'))
for (const plugin of plugins()) execFileSync(process.execPath, [CLI, 'pack', plugin.directory], { cwd: root, stdio: 'inherit' })
