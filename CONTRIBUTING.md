# Contributing

[简体中文](CONTRIBUTING.zh-CN.md) · [README](README.md)

## Before you start

This repository holds official plugins that the Latch authors maintain. To publish your own plugin, you do not need a pull request here. Publish it from your own GitHub repository (with a root `latch.catalog.json`, `latch-plugin.json` or `latch-app.json`), as an npm package, or as an exported `.latch-plugin.json`. A Latch administrator adds it with **Add plugin** in the Plugin marketplace, or with **Settings › Plugins › Import file…**. The [Latch plugin documentation](https://github.com/latch-code/latch/blob/main/docs/PLUGIN-DEVELOPMENT.md) describes the manifest, the npm package layout and each source.

## Package layout

Each plugin lives in `plugins/<id>/`: one manifest, the files it ships, and its project files. `package.json` is private, named `latch-plugin-<id>`, with the manifest's `version`; the root `package.json` holds the scripts and the toolchain. Host modules, service scripts and panels are written in TypeScript as `<name>.ts` in `src/`, `host/` or `service/`, typed with `@latch-code/plugin-sdk`, and `npm run build` bundles each into the `lib/<name>.mjs` the manifest names. `lib/` is committed, since Latch reads it from this repository. A plugin with TypeScript has its own `tsconfig.json`, usually extending the root `tsconfig.base.json`, and `npm run typecheck` checks each one as a separate program. Tests are `test/*.test.ts`, run by Node's type stripping, so sources use only erasable TypeScript and `.ts` import paths.

| Manifest | Use for | Contents |
| --- | --- | --- |
| `latch-plugin.json` | Skills, tools, session panels, Host modules | `formatVersion` 1 with `id`, `name`, `version`, `description` and any of `host`, `config`, `settings`, `skills`, `panels`, `dataPanels`, `services`, `harnesses`, `modelServices`. `formatVersion` 2 can also carry `apps` and `requires.appSdk`. |
| `latch-app.json` | Isolated app pages | `formatVersion` 2 with at least one entry in `apps` and no `host` or `panels`. |

| Contribution | Entry | Notes | Example |
| --- | --- | --- | --- |
| Skill | `.md` or `.txt` in `skills[].file` | At most 32,000 bytes. Model-visible instructions, not a script. | [shift-handoff](plugins/shift-handoff/) |
| Host module and tool | `lib/<name>.mjs` in `host`, built from `src/<name>.ts` or `host/<name>.ts` | Default export `defineHostModule({ activate(context, config) })`. Runs with the Host's permissions. Validate `config` yourself. | [release-review](plugins/release-review/) |
| Session panel | `lib/<name>.mjs` in `panels[].entry`, built from `src/<name>.ts` | Default export is a function component typed with `SessionPanelProps` that uses the `react` and `ui` it receives. Add `context: true` and use `ContextPanelProps` to receive context statistics. At most 1 MB. | [release-review](plugins/release-review/), [context-insights](plugins/context-insights/) |
| App page | `.ts`, `.tsx` or prebuilt `.js` in `apps[].entry` | Latch builds TypeScript pages in its sandbox, so the sources under `src/` ship and are not built here. They are type-checked here against the page types (see below). Declare each capability the page uses. | [release-check](plugins/release-check/) |

Manifests are strict: an unknown field or capability makes the whole package invalid. A package has at most 128 files, 1 MB per file, a 64 KiB manifest and 8 MiB in total. Latch does not install dependencies or compile JSX or TypeScript for Host modules and panels: the build bundles everything a module imports, and only `lib/` ships. Format 2 plugin names and page titles cannot contain 「」『』, colons or line breaks.

## Start a plugin

`latch-plugin init` scaffolds a plugin project from a template. `latch-plugin init <directory> --workspace` creates a new repository laid out like this one; inside this repository, scaffold into a new, empty `plugins/<id>/` without `--workspace`:

```sh
npx latch-plugin init plugins/<id> --template basic   # or settings-page, model-service, cli-harness
```

| Template | What it writes |
| --- | --- |
| `basic` | Format 1: `src/host.ts` registers a tool, `SKILL.md` is a skill. |
| `settings-page` | Format 2: `host/host.ts` reads the plugin's settings and registers a `view` method; `src/settings.tsx` is a settings page with `plugin.methods` and `plugin.settings`. |
| `model-service` | Format 1: a managed service, `service/server.ts`, that Latch starts with a port and a token file and that offers an OpenAI-compatible `/v1`. |
| `cli-harness` | Format 2: `harnesses` offers a local ACP command; a `status` method finds it with `context.findCommand`, and a settings page shows it and opens its sign-in. |

The scaffold is a standalone project, so fit it to this repository before the first build:

1. Delete its `.gitignore` (it ignores `lib/`, which is committed here) and its `README.md` (the catalog listing and the README tables describe the plugin).
2. Remove `scripts` and `devDependencies` from its `package.json`; the root's are used.
3. Add its catalog entry and a row to both README tables.
4. Run `npm install --ignore-scripts`, `npm run build` and `npm run check`.

Its `tsconfig.json`, tests and generated `src/latch-plugin.d.ts` stay as written.

## The toolkit

`@latch-code/plugin-sdk` has four entry points:

| Import | Contents |
| --- | --- |
| `@latch-code/plugin-sdk` | Types for plugins, `PluginContext`, tools, panels, providers and Harness drivers, with `definePlugin` and `defineHostModule`. |
| `@latch-code/plugin-sdk/page` | Declarations only: the `@latch-code/app-sdk` a page sees, and `.css`, `.png` and `.webp` imports. |
| `@latch-code/plugin-sdk/testing` | `createTestContext` for testing a Host module. |
| `@latch-code/plugin-sdk/node` | `findCommand`, `runCommand`, `startLoopbackRelay` and `serveHealth`, using only Node's built-in modules and bundled into the plugin by the build. |

- **Testing a Host module.** `createTestContext({ settings?, secrets?, config?, commands? })` returns a `PluginContext` that records every registration (`tools`, `uiPanels`, `clientPanels`, `methods`, `skills`, `providers`, `harnesses` and the rest). Activate with `await plugin.activate(context, context.config)` and assert on what it registered. `context.call(name, input, { local? })` runs a registered method the way the Host does, with JSON input and result and its timeout, and `dispose()` runs the cleanups in reverse. It checks none of Latch's security (device scopes, audit, page capabilities, rate limits), so try those in a real Latch. See [release-review's tests](plugins/release-review/test/host.test.ts).
- **Page types.** A page's entry starts with `/// <reference types="@latch-code/plugin-sdk/page" />`, and the plugin's `tsconfig.json` sets `"jsx": "react-jsx"` and `"types": []` and includes `src`, as in [release-check](plugins/release-check/). React's types come from the root's `@types/react`.
- **Generated types.** `npx latch-plugin types plugins/<id>` writes `src/latch-plugin.d.ts` from the manifest: the keys and value types of its `settings` for `context.settings.get` and `secret`, and the method names its pages list in `plugin.methods` for `latch.plugin.call`. Commit it and run it again after changing either; `latch-plugin check` warns when it is stale. See [lark](plugins/lark/src/latch-plugin.d.ts) for a plugin in this repository that declares settings, Host methods, a managed loopback service and a settings page.
- **Commands.** In a Host module, `context.findCommand(name)` finds a program on the PATH the Host sees. `findCommand` from `/node` only sees the module's own process. Throw plain `Error`s: the SDK has no error class of its own.

What else Latch offers a plugin (see [lark](plugins/lark/) for settings, methods, managed services and a settings page, and [Plugin development](https://github.com/latch-code/latch/blob/main/docs/PLUGIN-DEVELOPMENT.md) / [App pages](https://github.com/latch-code/latch/blob/main/docs/APP-PAGES.md) for the full contract):

- **Settings.** `settings` in the manifest declares up to 32 fields (`text`, `number`, `boolean`, `select`, `path` or `secret`) that a person fills in on the plugin's options in **Settings › Plugins**. A Host module reads them with `context.settings.get(key)` and `context.settings.secret(key)` in `activate`, and saving a change activates it again. Secret values never reach a device or a page.
- **Host methods for the plugin's own pages.** `context.registerMethod({ name, access, local, timeoutMs, run })` registers a method that the plugin's pages call with `latch.plugin.call(name, input)` when they list the name in the `plugin.methods` capability. Input and result are JSON.
- **Its own settings in a page.** The `plugin.settings` capability lets a page read the plugin's settings and status (`read`) and also change its non-secret, non-path settings, open Latch's own editor for a secret or a path, restart its services and open its sign-in (`write`).
- **A settings page.** A page with `placement: "settings"` appears at the top of the plugin's details in **Settings › Plugins** rather than in the list of apps, at most one per plugin.
- **A session sidebar panel page.** A page with `placement: "panel"` opens from **+** in the session right-hand sidebar instead of **Apps**, runs in the same isolated frame as other format 2 pages, and stays focused on visualization and read-only/interactive session workflows while configuration stays in the settings page.
- **Wired at install.** The model services (`modelServices`, `services[].offers`) and Harnesses (`harnesses`) a manifest offers are set up when the plugin is applied, with one confirmation on the Mac that lists each of them.

## Catalog entries

Add one entry per plugin to `plugins` in [`latch.catalog.json`](latch.catalog.json), which has `formatVersion` 1 and 1–64 entries.

| Field | Rule |
| --- | --- |
| `id` | Lowercase letters, digits and hyphens, at most 64 characters. Unique in the catalog, equal to the manifest's `id` and unchanged across versions. |
| `folder` | `plugins/<id>` |
| `manifest` | `latch-plugin.json` or `latch-app.json` |
| `files` | Every other file to ship, relative to the folder: exactly the entries the manifest names and, for an app page, every page source under `src/`. At most 128, unique ignoring case, never a manifest or catalog name. Regular UTF-8 text files only. |
| `facets` | Unique values from `skill`, `tool`, `panel`, `app`. The marketplace filters on them. |
| `en`, `zh` | Each has exactly six non-empty strings: `name`, `kind`, `summary`, `use`, `agent`, `access`. |

Write the listing fields for someone deciding whether to install:

- `name`: the listing name. Keep the manifest `name` the same as the `zh` name so two plugins stay distinguishable once installed.
- `kind`: the contributions, such as `Session panel · Tool · Skill`.
- `summary`: one sentence on what it does.
- `use`: where to open it, quoting Latch's UI labels exactly.
- `agent`: what the agent gets, including what a tool does not verify.
- `access`: which code runs with which permissions, the page capabilities, and that applying it needs confirmation on the Mac.

Latch's official catalog reader, `npm run check`, the Latch website (`/plugins/`) and the bundled marketplace all read `facets`, `en` and `zh` from a source catalog; generic third-party source catalogs that omit those fields are still supported. The reader also accepts prebuilt entries with `id`, `version`, `bundle`, `sha256` and optional `name` and `description`; this catalog lists source folders only. Each file path segment starts with a letter, digit, `_` or `-`. Paths cannot use `node_modules`, `dist` or `build` folders or names that look like secrets or keys.

## Versioning

Bump `version` in the manifest and `package.json` whenever the manifest or any shipped file changes, including a rebuilt `lib/` module. The version must match the Host's `releaseVersionSchema`: `MAJOR.MINOR.PATCH` with an optional `-prerelease` and `+build`, no leading zeros in numeric parts (including prerelease parts such as `-01`), and at most 64 characters. Latch only offers an update whose version is strictly higher than the downloaded and applied ones. Update the version in both README tables.

## Security requirements

A pull request is accepted only when every item holds:

- [ ] No secrets, credentials, tokens or text that looks like them, in any file, file name or listing. Latch refuses a source that contains secret-looking text or file names. `npm run check` runs that scan through `latch-plugin check`, but it only knows common formats, so check your files yourself.
- [ ] Only regular files. No symbolic or hard links. `latch-plugin check` and Latch both refuse them.
- [ ] No runtime dependencies or install steps. A plugin imports only `@latch-code/plugin-sdk` (and its `/node` entry) and its own source files, and the built `.mjs` is self-contained.
- [ ] No network, file system or process access in a Host module or panel unless the listing's `access` text states it.
- [ ] No `eval`, `new Function`, `innerHTML` or `dangerouslySetInnerHTML`. Untrusted text is rendered as text.
- [ ] App pages request the narrowest capabilities and storage scopes they use.
- [ ] Tool results describe only what the tool did. They never claim a test, check or verification that did not run.
- [ ] Tools validate their arguments in `execute`, including types, lengths, unknown keys and control characters, in addition to the JSON schema. Host modules validate `config` in `activate`.

Plugins and Host modules are trusted local code. Latch's approval and Mac confirmation are not an OS sandbox, so these requirements are the review's job.

## Build and try it

Use Node.js 24. Install from the public npm registry (the project's `.npmrc`) without running package scripts:

```sh
npm ci --ignore-scripts
npm run build       # src/, host/ or service/ *.ts → lib/*.mjs with esbuild
npm run typecheck   # tsc over scripts/, then over each plugin's tsconfig.json
npm test            # node --test plugins/*/test/*.test.ts
npm run check       # typecheck and test, then latch-plugin check on every plugin and this repository's rules
npm run pack        # latch-plugin pack into plugins/<id>/releases/ (ignored by Git)
```

`npm run check` fails when a type check or test fails, when a plugin breaks Latch's rules, when a catalog entry, README row or plugin file is out of step, or when `lib/` differs from a fresh build. CI runs the build, fails when it changes a committed file, and then runs `npm run check`.

The toolkit is `@latch-code/plugin-sdk` and `@latch-code/plugin-cli` from npm, pinned to one version in the two `devDependencies` of the root `package.json`. To move to a new release, change both, run `npm install --ignore-scripts` and `npm run build`, and commit the rebuilt `lib/` with it. `esbuild`, `typescript`, `@types/react` and `@types/node` stay at the versions the toolkit pins.

To try a plugin, use a test Mac with the Latch desktop app:

1. Open **Plugin marketplace**, choose **Add plugin**, enter the checkout's absolute path and choose **Find**. You can also enter the path of a bundle from `npm run pack`, or choose it with **Settings › Plugins › Import file…**.
2. Choose **Preview release**, then **Save as draft** and **Review draft**. Check the files, entries and capabilities.
3. For an app page, build the draft and preview it with sample data.
4. Apply the draft, confirm on the Mac when Latch asks, and use the plugin from the place named in `use`. Check that the applied version matches the manifest.

## Pull request checklist

- [ ] Source, built `lib/`, manifest and catalog entry are updated together, and `version` is bumped in the manifest and `package.json`.
- [ ] `npm run build` and `npm run check` pass, and new logic has a test.
- [ ] Both README tables show the plugin, its version, kind and access.
- [ ] `en` and `zh` listings say the same thing.
- [ ] The security requirements above hold.
- [ ] The description gives the plugin id and version, what changed for users, and any new capability or compatibility requirement.
- [ ] The description names the Latch version you tried and how you checked preview, apply and first use.

## Bundling a plugin with Latch

The **Bundled with Latch** tab and the Latch website read `examples/latch.catalog.json` in the [Latch repository](https://github.com/latch-code/latch), not this repository. To ship a plugin or an update in a Latch release, open a separate pull request there. Copy the manifest and the files the catalog lists to `examples/<id>/`, and the catalog entry to `examples/latch.catalog.json`, with `folder` set to `<id>`. Then verify install and first use from the marketplace. Until that change ships, the bundled copy keeps its earlier version.
