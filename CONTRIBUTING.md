# Contributing

[简体中文](CONTRIBUTING.zh-CN.md) · [README](README.md)

## Before you start

This repository holds official plugins that the Latch authors maintain. To publish your own plugin, you do not need a pull request here. Publish it from your own GitHub repository (with a root `latch.catalog.json`, `latch-plugin.json` or `latch-app.json`), as an npm package, or as an exported `.latch-plugin.json`. A Latch administrator adds it with **Add plugin** in the Plugin marketplace, or with **Settings › Plugins › Import file…**. The [Latch plugin documentation](https://github.com/latch-code/latch/blob/main/docs/PLUGIN-DEVELOPMENT.md) describes the manifest, the npm package layout and each source.

## Package layout

Each plugin lives in `plugins/<id>/`: one manifest, the files it ships, and its project files. `package.json` is private, named `latch-plugin-<id>`, with the manifest's `version`. Host modules and panels are written in TypeScript as `src/<name>.ts`, typed with `@latch/plugin-sdk`, and `npm run build` bundles each into the `lib/<name>.mjs` the manifest names. `lib/` is committed, since Latch reads it from this repository. Tests are `test/*.test.ts`, run by Node's type stripping, so sources use only erasable TypeScript and `.ts` import paths.

| Manifest | Use for | Contents |
| --- | --- | --- |
| `latch-plugin.json` | Skills, tools, session panels, Host modules | `formatVersion` 1 with `id`, `name`, `version`, `description` and any of `host`, `config`, `skills`, `panels`, `dataPanels`. `formatVersion` 2 can also carry `apps` and `requires.appSdk`. |
| `latch-app.json` | Isolated app pages | `formatVersion` 2 with at least one entry in `apps` and no `host` or `panels`. |

| Contribution | Entry | Notes | Example |
| --- | --- | --- | --- |
| Skill | `.md` or `.txt` in `skills[].file` | At most 32,000 bytes. Model-visible instructions, not a script. | [shift-handoff](plugins/shift-handoff/) |
| Host module and tool | `lib/<name>.mjs` in `host`, built from `src/<name>.ts` | Default export `defineHostModule({ activate(context, config) })`. Runs with the Host's permissions. Validate `config` yourself. | [release-review](plugins/release-review/) |
| Session panel | `lib/<name>.mjs` in `panels[].entry`, built from `src/<name>.ts` | Default export is a function component typed with `SessionPanelProps` that uses the `react` and `ui` it receives. Add `context: true` and use `ContextPanelProps` to receive context statistics. At most 1 MB. | [release-review](plugins/release-review/), [context-insights](plugins/context-insights/) |
| App page | `.ts`, `.tsx` or prebuilt `.js` in `apps[].entry` | Latch builds TypeScript pages in its sandbox, so the sources under `src/` ship and are not built or type-checked here. Declare each capability the page uses. | [release-check](plugins/release-check/) |

Manifests are strict: an unknown field or capability makes the whole package invalid. A package has at most 128 files, 1 MB per file, a 64 KiB manifest and 8 MiB in total. Latch does not install dependencies or compile JSX or TypeScript for Host modules and panels: the build bundles everything a module imports, and only `lib/` ships. Format 2 plugin names and page titles cannot contain 「」『』, colons or line breaks.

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

Latch's reader ignores `facets`, `en` and `zh` in a source catalog. `npm run check` and Latch's bundled marketplace read them. The reader also accepts prebuilt entries with `id`, `version`, `bundle`, `sha256` and optional `name` and `description`; this catalog lists source folders only. Each file path segment starts with a letter, digit, `_` or `-`. Paths cannot use `node_modules`, `dist` or `build` folders or names that look like secrets or keys.

## Versioning

Bump `version` in the manifest and `package.json` whenever the manifest or any shipped file changes, including a rebuilt `lib/` module. The version must match the Host's `releaseVersionSchema`: `MAJOR.MINOR.PATCH` with an optional `-prerelease` and `+build`, no leading zeros in numeric parts (including prerelease parts such as `-01`), and at most 64 characters. Latch only offers an update whose version is strictly higher than the downloaded and applied ones. Update the version in both README tables.

## Security requirements

A pull request is accepted only when every item holds:

- [ ] No secrets, credentials, tokens or text that looks like them, in any file, file name or listing. Latch refuses a source that contains secret-looking text or file names. `npm run check` runs that scan through `latch-plugin check`, but it only knows common formats, so check your files yourself.
- [ ] Only regular files. No symbolic or hard links. `latch-plugin check` and Latch both refuse them.
- [ ] No runtime dependencies or install steps. A plugin imports only `@latch/plugin-sdk` and its own `src/` files, and the built `.mjs` is self-contained.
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
npm run build       # src/*.ts → lib/*.mjs with esbuild
npm run typecheck   # tsc over every plugin's src/ and test/ and scripts/, except the app page
npm test            # node --test plugins/*/test/*.test.ts
npm run check       # latch-plugin check on every plugin, then this repository's rules
npm run pack        # latch-plugin pack into plugins/<id>/releases/ (ignored by Git)
```

`npm run check` fails when a plugin breaks Latch's rules, when a catalog entry, README row or plugin file is out of step, or when `lib/` differs from a fresh build. CI runs all of these and fails when the build changes a committed file.

The toolkit comes from the Latch repository and is not on npm yet: `vendor/` holds its tarballs, built there with `pnpm build:plugin-sdk` and `pnpm build:plugin-cli`. Their two `devDependencies` in the root `package.json` are the one place to switch to registry versions once they are published; run `npm install --ignore-scripts` afterwards and delete `vendor/`. `esbuild` and `typescript` stay at the versions the toolkit pins.

To try a plugin, use a test Mac with the Latch desktop app:

1. Open **Plugin marketplace**, choose **Add plugin**, enter the checkout's absolute path and choose **Find**. You can also enter the path of a bundle from `npm run pack`, or choose it with **Settings › Plugins › Import file…**.
2. Choose **Preview release**, then **Save as draft** and **Review draft**. Check the files, entries and capabilities.
3. For an app page, build the draft and preview it with sample data.
4. Apply the draft, confirm on the Mac when Latch asks, and use the plugin from the place named in `use`. Check that the applied version matches the manifest.

## Pull request checklist

- [ ] Source, built `lib/`, manifest and catalog entry are updated together, and `version` is bumped in the manifest and `package.json`.
- [ ] `npm run build`, `npm run typecheck`, `npm test` and `npm run check` pass, and new logic has a test.
- [ ] Both README tables show the plugin, its version, kind and access.
- [ ] `en` and `zh` listings say the same thing.
- [ ] The security requirements above hold.
- [ ] The description gives the plugin id and version, what changed for users, and any new capability or compatibility requirement.
- [ ] The description names the Latch version you tried and how you checked preview, apply and first use.

## Bundling a plugin with Latch

The **Bundled with Latch** tab and the Latch website read `examples/latch.catalog.json` in the [Latch repository](https://github.com/latch-code/latch), not this repository. To ship a plugin or an update in a Latch release, open a separate pull request there. Copy the manifest and the files the catalog lists to `examples/<id>/`, and the catalog entry to `examples/latch.catalog.json`, with `folder` set to `<id>`. Then verify install and first use from the marketplace. Until that change ships, the bundled copy keeps its earlier version.
