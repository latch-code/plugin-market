# 贡献指南

[English](CONTRIBUTING.md) · [README](README.zh-CN.md)

## 开始之前

本仓库存放 Latch 作者维护的官方插件。发布你自己的插件不需要向这里提交 PR：从你自己的 GitHub 仓库发布（根目录有 `latch.catalog.json`、`latch-plugin.json` 或 `latch-app.json`），发布为 npm 包，或分发导出的 `.latch-plugin.json`。Latch 管理员在插件市场的「添加插件」或「设置 › 插件 › 导入文件…」中添加。声明、npm 包结构和各种来源见 [Latch 插件开发文档](https://github.com/latch-code/latch/blob/main/docs/PLUGIN-DEVELOPMENT.md)。

## 包结构

每个插件放在 `plugins/<id>/`：一份声明、它交付的文件和工程文件。`package.json` 是私有的，名为 `latch-plugin-<id>`，`version` 与声明相同；脚本与工具链在根 `package.json`。Host 模块、服务脚本和面板用 TypeScript 写成 `src/`、`host/` 或 `service/` 中的 `<name>.ts`，类型来自 `@latch-code/plugin-sdk`，`npm run build` 把每个模块打包成声明指向的 `lib/<name>.mjs`。`lib/` 要提交，因为 Latch 从本仓库读取它。含 TypeScript 的插件有自己的 `tsconfig.json`，通常继承根目录的 `tsconfig.base.json`，`npm run typecheck` 把每一份作为独立的程序检查。测试是 `test/*.test.ts`，由 Node 的类型剥离运行，所以源码只用可擦除的 TypeScript 语法，导入路径写 `.ts`。

| 声明 | 用于 | 内容 |
| --- | --- | --- |
| `latch-plugin.json` | 技能、工具、会话面板、Host 模块 | `formatVersion` 1，含 `id`、`name`、`version`、`description`，以及 `host`、`config`、`settings`、`skills`、`panels`、`dataPanels`、`services`、`harnesses`、`modelServices` 中的任意几项。`formatVersion` 2 另可带 `apps` 和 `requires.appSdk`。 |
| `latch-app.json` | 隔离的应用页面 | `formatVersion` 2，`apps` 至少一项，不含 `host` 或 `panels`。 |

| 贡献 | 入口 | 说明 | 示例 |
| --- | --- | --- | --- |
| 技能 | `skills[].file` 中的 `.md` 或 `.txt` | 不超过 32,000 字节。是模型可见的指令，不是脚本。 | [shift-handoff](plugins/shift-handoff/) |
| Host 模块与工具 | `host` 中的 `lib/<name>.mjs`，由 `src/<name>.ts` 或 `host/<name>.ts` 构建 | 默认导出 `defineHostModule({ activate(context, config) })`，以 Host 的权限运行。`config` 由模块自己校验。 | [release-review](plugins/release-review/) |
| 会话面板 | `panels[].entry` 中的 `lib/<name>.mjs`，由 `src/<name>.ts` 构建 | 默认导出函数组件，props 类型为 `SessionPanelProps`，使用传入的 `react` 与 `ui`。声明 `context: true` 并用 `ContextPanelProps` 才会收到上下文统计。不超过 1 MB。 | [release-review](plugins/release-review/)、[context-insights](plugins/context-insights/) |
| 应用页面 | `apps[].entry` 中的 `.ts`、`.tsx` 或预先构建的 `.js` | Latch 在沙箱中构建 TypeScript 页面，所以交付的是 `src/` 下的源码，本仓库不构建它们，但按页面类型做类型检查（见下文）。声明页面用到的每项能力。 | [release-check](plugins/release-check/) |

声明是严格校验的：未知字段或未知能力会让整个包无效。一个包最多 128 个文件，单文件 1 MB，声明 64 KiB，总计 8 MiB。Latch 不为 Host 模块和面板安装依赖，也不编译 JSX 或 TypeScript：构建把模块导入的一切打包进去，只交付 `lib/`。格式 2 的插件名称与页面标题不能含「」『』、冒号或换行。

## 新建插件

`latch-plugin init` 按模板生成插件工程。`latch-plugin init <目录> --workspace` 新建一个与本仓库结构相同的仓库；在本仓库里不加 `--workspace`，生成到新的空目录 `plugins/<id>/`：

```sh
npx latch-plugin init plugins/<id> --template basic   # 或 settings-page、model-service、cli-harness
```

| 模板 | 生成什么 |
| --- | --- |
| `basic` | 格式 1：`src/host.ts` 注册一个工具，`SKILL.md` 是一份技能。 |
| `settings-page` | 格式 2：`host/host.ts` 读取插件设置并注册 `view` 方法；`src/settings.tsx` 是带 `plugin.methods` 与 `plugin.settings` 的设置页。 |
| `model-service` | 格式 1：托管服务 `service/server.ts`，由 Latch 传入端口和令牌文件启动，提供 OpenAI 兼容的 `/v1`。 |
| `cli-harness` | 格式 2：`harnesses` 提供一个本机 ACP 命令；`status` 方法用 `context.findCommand` 找它，设置页显示它并打开登录。 |

生成的是独立工程，首次构建前按本仓库调整：

1. 删除它的 `.gitignore`（它忽略 `lib/`，而这里要提交 `lib/`）和 `README.md`（插件由目录清单介绍和 README 表格说明）。
2. 删除它 `package.json` 中的 `scripts` 与 `devDependencies`，使用根目录的。
3. 添加目录清单条目，并在两份 README 表格中各加一行。
4. 运行 `npm install --ignore-scripts`、`npm run build` 和 `npm run check`。

它的 `tsconfig.json`、测试和生成的 `src/latch-plugin.d.ts` 保持原样。

## 工具链

`@latch-code/plugin-sdk` 有四个入口：

| 导入 | 内容 |
| --- | --- |
| `@latch-code/plugin-sdk` | 插件、`PluginContext`、工具、面板、Provider 与 Harness Driver 的类型，以及 `definePlugin` 和 `defineHostModule`。 |
| `@latch-code/plugin-sdk/page` | 只有声明：页面看到的 `@latch-code/app-sdk`，以及 `.css`、`.png`、`.webp` 导入。 |
| `@latch-code/plugin-sdk/testing` | 测试 Host 模块用的 `createTestContext`。 |
| `@latch-code/plugin-sdk/node` | `findCommand`、`runCommand`、`startLoopbackRelay` 和 `serveHealth`，只用 Node 自带模块，由构建打进插件。 |

- **测试 Host 模块。** `createTestContext({ settings?, secrets?, config?, commands? })` 返回记录全部注册的 `PluginContext`（`tools`、`uiPanels`、`clientPanels`、`methods`、`skills`、`providers`、`harnesses` 等）。用 `await plugin.activate(context, context.config)` 激活，再断言注册了什么。`context.call(name, input, { local? })` 像 Host 那样调用注册的方法，输入与结果经 JSON 并有超时；`dispose()` 逆序运行清理。它不检查 Latch 的安全（设备 scope、审计、页面能力、限速），这些要在真正的 Latch 里试。见 [release-review 的测试](plugins/release-review/test/host.test.ts)。
- **页面类型。** 页面入口第一行写 `/// <reference types="@latch-code/plugin-sdk/page" />`，插件的 `tsconfig.json` 设 `"jsx": "react-jsx"` 与 `"types": []`、包含 `src`，见 [release-check](plugins/release-check/)。React 的类型来自根目录的 `@types/react`。
- **类型生成。** `npx latch-plugin types plugins/<id>` 按声明写 `src/latch-plugin.d.ts`：`settings` 的键与值类型（给 `context.settings.get` 与 `secret`），以及页面在 `plugin.methods` 中列出的方法名（给 `latch.plugin.call`）。提交这个文件，改了其中任何一项后重新运行；文件过期时 `latch-plugin check` 会提示。本仓库中声明了设置、Host 方法、托管回环服务与设置页的示例见 [lark](plugins/lark/src/latch-plugin.d.ts)。
- **命令。** 在 Host 模块里用 `context.findCommand(name)` 按 Host 看到的 PATH 找程序；`/node` 的 `findCommand` 只看模块自己的进程。抛出普通的 `Error`：SDK 没有自己的错误类。

Latch 还为插件提供以下能力（本仓库中的 [lark](plugins/lark/) 已使用设置、Host 方法、托管服务与设置页，完整契约见 [插件开发](https://github.com/latch-code/latch/blob/main/docs/PLUGIN-DEVELOPMENT.md) 与 [插件页面](https://github.com/latch-code/latch/blob/main/docs/APP-PAGES.md)）：

- **设置。** 声明中的 `settings` 定义至多 32 个字段（`text`、`number`、`boolean`、`select`、`path` 或 `secret`），由人在「设置 › 插件 › 选项」中填写。Host 模块在 `activate` 里用 `context.settings.get(key)` 与 `context.settings.secret(key)` 读取，保存修改后 Host 再激活一次。秘密值不回到任何设备或页面。
- **给自己页面的 Host 方法。** `context.registerMethod({ name, access, local, timeoutMs, run })` 注册的方法，插件的页面在 `plugin.methods` 能力中列出名字后用 `latch.plugin.call(name, input)` 调用。输入与结果都是 JSON。
- **在页面里管理自己的设置。** `plugin.settings` 能力让页面读取插件的设置与状态（`read`），另可修改普通设置（秘密与路径除外）、打开 Latch 自己的秘密或路径编辑框、重启插件的服务、打开登录（`write`）。
- **设置页。** `placement: "settings"` 的页面显示在「设置 › 插件」中该插件详情的顶部，不列在应用中，每个插件至多一个。
- **会话侧栏页面。** `placement: "panel"` 的页面在会话右侧栏「＋」菜单与页签中打开、不列在应用中，运行在与格式 2 应用页相同的隔离框内，聚焦可视化与会话伴随交互，配置与凭据管理留在设置页。
- **安装时接好。** 声明提供的模型服务（`modelServices`、`services[].offers`）与 Harness（`harnesses`）在应用插件时一起接好，只需在 Mac 上确认一次，确认单逐项列出。

## 目录清单条目

在 [`latch.catalog.json`](latch.catalog.json) 的 `plugins` 中为每个插件写一项。清单的 `formatVersion` 为 1，含 1 到 64 项。

| 字段 | 规则 |
| --- | --- |
| `id` | 小写字母、数字和连字符，不超过 64 个字符。在清单中唯一，等于声明的 `id`，各版本保持不变。 |
| `folder` | `plugins/<id>` |
| `manifest` | `latch-plugin.json` 或 `latch-app.json` |
| `files` | 其余所有要交付的文件，相对于该目录：恰好是声明指向的入口，应用页面另加 `src/` 下的全部页面源码。最多 128 个，忽略大小写后不重复，不能是声明或清单的文件名。只收普通的 UTF-8 文本文件。 |
| `facets` | 取自 `skill`、`tool`、`panel`、`app` 的不重复值，插件市场按它筛选。 |
| `en`、`zh` | 各含六个非空字符串：`name`、`kind`、`summary`、`use`、`agent`、`access`，不能有其他字段。 |

介绍字段写给正在决定是否安装的人：

- `name`：列表中的名称。声明的 `name` 与 `zh` 的名称保持一致，安装后两个插件才能区分。
- `kind`：贡献类型，例如「会话面板 · 工具 · 技能」。
- `summary`：一句话说明用途。
- `use`：在哪里打开，界面文字照 Latch 原样引用。
- `agent`：Agent 得到什么，包括工具不核实的内容。
- `access`：哪些代码以什么权限运行、页面能力，以及应用前需在 Mac 上确认。

Latch 的官方目录读取器、`npm run check`、官网插件市场（`/plugins/`）与随附市场都会读取源码目录清单中的 `facets`、`en` 和 `zh`；第三方普通源码目录清单省略这些字段时仍可读取。读取器也接受预先构建的条目，含 `id`、`version`、`bundle`、`sha256` 及可选的 `name`、`description`；本目录清单只列源码目录。文件路径的每一段以字母、数字、`_` 或 `-` 开头，不能经过 `node_modules`、`dist` 或 `build` 目录，也不能用看起来像密钥或私钥的名称。

## 版本

声明或任何交付文件改动时（包括重新构建的 `lib/` 模块），都要提高声明与 `package.json` 中的 `version`。版本须符合 Host 的 `releaseVersionSchema`：`MAJOR.MINOR.PATCH`，可带 `-预发布` 与 `+构建`，数字部分（包括 `-01` 这样的预发布部分）不能有前导零，不超过 64 个字符。Latch 只提供版本严格高于已下载和已应用版本的更新。同时更新两份 README 表格中的版本。

## 安全要求

只有全部满足以下各项，PR 才会被接受：

- [ ] 任何文件、文件名或介绍中都没有密钥、凭据、令牌或看起来像它们的文本。来源含疑似密钥的文本或文件名时 Latch 会拒绝；`npm run check` 经 `latch-plugin check` 做这项扫描，但只认识常见格式，请自行检查。
- [ ] 只有普通文件，没有符号链接或硬链接。`latch-plugin check` 和 Latch 都会拒绝它们。
- [ ] 没有运行时依赖和安装步骤。插件只导入 `@latch-code/plugin-sdk`（及其 `/node` 入口）与自己的源码文件，构建出的 `.mjs` 自包含。
- [ ] Host 模块或面板不联网、不访问文件系统、不启动进程，除非介绍的 `access` 写明。
- [ ] 不用 `eval`、`new Function`、`innerHTML` 或 `dangerouslySetInnerHTML`，不可信文本按文本渲染。
- [ ] 应用页面只申请用到的最窄能力和存储范围。
- [ ] 工具结果只描述工具实际做了什么，不声称做过没有运行的测试、检查或核实。
- [ ] 工具在 `execute` 中校验参数（类型、长度、未知字段、控制字符），而不只依赖 JSON Schema。Host 模块在 `activate` 中校验 `config`。

插件和 Host 模块是可信本机代码。Latch 的批准和 Mac 上的确认不是操作系统沙箱，所以这些要求由审阅把关。

## 构建与试用

使用 Node.js 24。从公开的 npm 仓库安装（工程的 `.npmrc`），不运行包脚本：

```sh
npm ci --ignore-scripts
npm run build       # 用 esbuild 把 src/、host/ 或 service/ 中的 *.ts 构建为 lib/*.mjs
npm run typecheck   # 对 scripts/ 运行 tsc，再对每个插件的 tsconfig.json 运行
npm test            # node --test plugins/*/test/*.test.ts
npm run check       # 先类型检查和测试，再对每个插件运行 latch-plugin check 并检查本仓库的规则
npm run pack        # latch-plugin pack 到 plugins/<id>/releases/（Git 忽略）
```

类型检查或测试失败、插件违反 Latch 的规则、目录清单条目、README 行或插件文件对不上，或 `lib/` 与重新构建的结果不同时，`npm run check` 失败。CI 先构建，构建改动了已提交的文件时失败，再运行 `npm run check`。

工具链是 npm 上的 `@latch-code/plugin-sdk` 与 `@latch-code/plugin-cli`，在根 `package.json` 的两个 `devDependencies` 固定为同一版本。换新版本时同时改这两项，运行 `npm install --ignore-scripts` 与 `npm run build`，把重新构建的 `lib/` 一起提交。`esbuild`、`typescript`、`@types/react` 与 `@types/node` 保持工具链固定的版本。

在装有 Latch 桌面端的测试 Mac 上试用：

1. 打开「插件市场」，选「添加插件」，输入克隆目录的绝对路径，点「查找」。也可以输入 `npm run pack` 生成的插件包路径，或在「设置 › 插件 › 导入文件…」中选择它。
2. 点「预览版本」，再点「保存为草稿」和「审阅草稿」，核对文件、入口和能力。
3. 应用页面先构建草稿，用样例数据预览。
4. 应用草稿，Latch 请求时在 Mac 上确认，然后从 `use` 写明的位置使用插件。核对已应用的版本与声明一致。

## PR 检查清单

- [ ] 源码、构建出的 `lib/`、声明和目录清单条目一起更新，声明与 `package.json` 的 `version` 已提高。
- [ ] `npm run build` 和 `npm run check` 通过，新逻辑有测试。
- [ ] 两份 README 表格都列出插件及其版本、类型和访问范围。
- [ ] `en` 与 `zh` 介绍内容一致。
- [ ] 满足上面的安全要求。
- [ ] 描述写明插件标识和版本、对用户的变化，以及新增的能力或兼容性要求。
- [ ] 描述写明试用的 Latch 版本，以及如何核对预览、应用和首次使用。

## 随 Latch 发布

「随 Latch 附带」页签和 Latch 官网读取 [Latch 仓库](https://github.com/latch-code/latch)的 `examples/latch.catalog.json`，而不是本仓库。要在 Latch 的某个版本中附带插件或更新，请在那里另提 PR：把声明和目录清单列出的文件复制到 `examples/<id>/`，把目录清单条目复制到 `examples/latch.catalog.json`，`folder` 写 `<id>`。然后从插件市场核对安装和首次使用。在这项改动发布之前，随附的副本保持原来的版本。
