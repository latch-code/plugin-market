# Official Latch plugins

[简体中文](README.zh-CN.md)

This repository holds the plugins maintained by the Latch authors and the catalog that lists them. Each plugin is a TypeScript project under `plugins/` with a manifest Latch validates, built and checked with Latch's plugin toolkit (`latch-plugin`). [`latch.catalog.json`](latch.catalog.json) at the root lets Latch list and install the plugins from a GitHub URL or a local checkout.

## Plugins

| Plugin | ID | Version | Kind | What it does | What it can access |
| --- | --- | --- | --- | --- | --- |
| [Shift handoff](plugins/shift-handoff/) | `shift-handoff` | 1.1.0 | Skill | Turns a conversation into handoff notes: next action, evidence for completed work, open questions. | Text only. One skill file that the selected agent reads. No code. |
| [Release checklist panel](plugins/release-review/) | `release-review` | 1.0.3 | Session panel · Tool · Skill | Mark release criteria beside a built-in agent session and add them to the draft for the agent to check. The tool only summarizes the supplied checklist and does not verify it. | Trusted local code: a Host module with the Host's permissions and a React panel with the workbench page's permissions. Confirm on the Mac before it is applied. |
| [Release check history](plugins/release-check/) | `release-check` | 1.0.3 | App page | Starts a release check for a project in a new session and keeps each item's result, evidence and notes. | Isolated page with `tasks.read`, `tasks.start` for any project, `tasks.readOwn` and `storage` (plugin, project). Its sessions use the project's default permissions. Grant these capabilities on the Mac. |
| [Context](plugins/context-insights/) | `context-insights` | 1.4.0 | Session panel | Diagnoses agent signal acquisition and execution recovery in the right sidebar with donut rings, execution timelines, a 2D payload treemap, and direct jumps. | Trusted React panel with the workbench page's permissions. Reads the current session's context statistics and turn, tool and file navigation that the workbench supplies. Confirm on the Mac before it is applied. |
| [Lark / Feishu](plugins/lark/) | `lark` | 1.5.0 | Tools · Skill · Settings page | Connect a bot to a Personal Agent with the official `lark-cli`. Chat through direct messages or group mentions. Compatible hosts reply in the original conversation with live Typing/DONE reaction feedback, optional CardKit 2.0 streaming cards, per-conversation review controls, and answering an Agent's question by number where allowed in Latch. | Trusted local Host module, loopback bridge service, and isolated settings page (`plugin.methods`, `plugin.settings`). Runs your signed-in `lark-cli` without reading credential files. Confirm on the Mac before applying. |

## Install

Install in the Latch desktop app on the Mac that runs Latch. Every route saves a draft first.

- **Marketplace.** Open **Plugin marketplace** from the sidebar. **Latch official** fetches the live catalog and all official plugins (including **Lark / Feishu**) directly from this repository's `main` branch over anonymous public HTTPS, falling back to the bundled copies offline. Choose a plugin, then **Review and install** (or **Review update** when a newer version is published).
- **GitHub URL.** In the marketplace, choose **Add plugin**, enter `https://github.com/latch-code/plugin-market` in **npm package name, GitHub URL, or folder path**, and choose **Find**. A `/tree/<branch-or-tag>` suffix selects another ref. Latch reads GitHub anonymously at a fixed commit, without a token or sign-in, so this works only for public repositories.
- **Local checkout or bundle.** Clone the repository on that Mac and enter the checkout's absolute path or a `~/` path in the same field. The path cannot be in a hidden folder, `~/Library` or the Latch data directory. You can also run `npm run pack` and enter the path of a bundle in `plugins/<id>/releases/`, or choose it with **Settings › Plugins › Import file…**.

For GitHub and local sources, choose **Preview release** on a plugin, then **Save as draft** and **Review draft**. The review shows the source and revision, skills, panels, executable entries and page capabilities. An update also shows what changed since the applied version. Apply the draft from plugin settings. Latch asks for confirmation on the Mac before it applies new or changed Host modules or React panels, or page capabilities wider than those already approved. Text-only packages such as Shift handoff apply without it.

## Trust model

- Plugins are trusted local code. A Host module runs with the Host process's permissions and can read and write files, start programs or use the network. A React panel has the same permissions as the workbench page.
- Tool approval, path checks, the egress policy and the Mac confirmation do not isolate plugin code. An approval records that you trust that code. It is not an OS sandbox.
- App pages run in an opaque isolated frame without device credentials or network access. They can only use the capabilities declared in the manifest and approved on the Mac, and the Host checks every call against the applied manifest. Sessions a page starts use the project's default permissions and no private context.

## Repository layout

| Path | Contents |
| --- | --- |
| `latch.catalog.json` | Source catalog: one entry per plugin with its folder, manifest, shipped files, facets and English and Chinese listing |
| `plugins/<id>/` | One plugin: `latch-plugin.json` or `latch-app.json`, `package.json`, `tsconfig.json`, TypeScript sources in `src/` (Host modules and services can also be in `host/` and `service/`), tests in `test/`, and the built modules in `lib/` that the manifest names |
| `scripts/` | `build`, `typecheck`, `check` and `pack`, run with `npm run` |
| `tsconfig.base.json` | The compiler options the plugins' `tsconfig.json` files extend |

```sh
npm ci --ignore-scripts
npm run build       # src/*.ts → lib/*.mjs for every plugin
npm run typecheck   # scripts/ and each plugin's tsconfig.json, pages included
npm test
npm run check       # typecheck, test, then latch-plugin check on every plugin, the catalog, README tables and an up-to-date lib/
npm run pack        # plugins/<id>/releases/: the .latch-plugin.json bundle and an npm package directory
```

To start a plugin, `npx latch-plugin init plugins/<id> --template basic|settings-page|model-service|cli-harness`; [Contributing](CONTRIBUTING.md#start-a-plugin) says how to fit it to this repository and what the SDK offers.

## Links

- [Contributing](CONTRIBUTING.md)
- [License](LICENSE) (MIT)
- [Latch repository](https://github.com/latch-code/latch)
