# Plan: Copy-in plugins

## Goal and scope

Change Pinelab's plugin distribution model from published npm packages to self-contained, tested Vendure features that consumers copy into their own projects and maintain themselves.

Update the repository guidelines, dependency enforcement, CI and documentation website. **Do not migrate any existing plugins as part of this change.**

## 1. Philosophy and terminology

Rewrite `PHILISOPHY.md` around these principles:

- **Copy, configure, own.** Consumers copy a working feature, register it in Vendure and take ownership of the code.
- **Open for modification.** Prefer straightforward, editable code over abstractions designed to accommodate every possible consumer.
- **Self-contained.** Everything needed to understand, modify and test a plugin travels with its folder.
- **Production-tested building blocks.** Consumers benefit from proven solutions without having to build them from scratch.
- **No publishing overhead.** No npm releases, version management or upgrade cycles. Improvements are shared through the repository, not automatically distributed.

Create `GLOSSARY.md` defining:

| Term | Meaning |
|---|---|
| Copy-in plugin | A self-contained plugin copied into a consumer's project and maintained there. |
| npm plugin | A legacy plugin distributed through npm. |
| Consumer | The project adopting and maintaining a plugin. |

## 2. File structure and coding standards

Update `CODING_STANDARDS.md` to reference `PHILISOPHY.md` whenever creating or modifying plugins.

Document the following structure:

```text
plugins/
  order-cleanup/
    order-cleanup.plugin.ts
    constants.ts
    types.ts
    services/
      order-cleanup.service.ts
    api/
    entities/
    dashboard/
    e2e.spec.ts
    README.md
    AGENTS.md
    LICENSE
```

Only include directories and files that serve an actual purpose.

### Mandatory rules

- No `src/`, `dist/`, `package.json` or `CHANGELOG.md`.
- No imports from other plugins, repository utilities or shared fixtures.
- Allow Node built-ins and dependencies available in a standard Vendure project.
- Preserve the MIT license.
- Keep relative imports within the plugin folder.
- Document tested Vendure compatibility in the README.
- Use Git history instead of plugin versioning.

### Testing

- Use `node:test` and `node:assert/strict`, not Vitest.
- Keep the complete E2E suite in `e2e.spec.ts`.
- Prefer inline fixtures, initial data and product creation.
- Allow plugin-local fixtures when inline fixtures become impractical.
- Allow Vendure testing and TypeScript tooling as development prerequisites.
- Keep SQLite caches in the plugin's own `__data__/` directory.

Native Node 24 cannot execute Vendure decorators directly. Establish and verify a decorator-compatible TypeScript execution method using Node's test runner before documenting the exact command.

### Plugin AGENTS.md

Each plugin must contain independently usable instructions for running, testing and modifying it, including:

> Fixed an issue? Please report it at https://github.com/Pinelab-studio/pinelab-vendure-plugins/issues so we can incorporate the fix into the original plugin.

### Plugin README.md

Include:

- What the plugin does.
- How to copy and register it.
- Configuration and usage examples.
- Vendure compatibility and prerequisites.
- How to run its tests.
- A clear explanation that the consumer owns maintenance of their copy.

Update root `AGENTS.md` to distinguish both plugin models and retire the npm-first creation instructions in `packages/_vendure-plugin-template/README.md`.

## 3. Enforce self-containment

Add `dependency-cruiser` as a root development dependency, with a configuration and a `yarn check:dependencies` command.

Apply the rules exclusively to `plugins/*`.

| Dependency | Allowed |
|---|---|
| Files within the same plugin | Yes |
| Node built-ins | Yes |
| Standard Vendure project dependencies | Yes |
| Vendure testing tooling in tests | Yes |
| Another copy-in plugin | No |
| Legacy `packages/*` code | No |
| Repository-level utilities or fixtures | No |
| Additional third-party dependencies | No |
| Re-exports crossing plugin boundaries | No |

Use dependency-cruiser's folder capture groups to enforce boundaries dynamically, without maintaining a list of plugin names. Include type-only dependencies.

Exporting a plugin's own classes for registration by the consumer remains allowed.

## 4. CI and publishing

Update `.github/workflows/test.yaml`:

- Discover changed copy-in plugins separately from npm packages.
- Run their E2E tests using the documented Node command.
- Run dependency-cruiser validation.
- Retest all copy-in plugins when relevant shared tooling changes.
- Handle repositories with no copy-in plugins yet.
- Preserve existing npm plugin CI behavior.

Use a minimal test fixture to verify the new workflow without migrating a production plugin.

**Publishing requires no workflow changes.** The current `.github/workflows/publish.yaml` only publishes eligible directories under `packages/`. Copy-in plugins live outside that directory and have no package manifest.

## 5. Documentation website

Extend `docs-website/src/utils/plugins.ts` and `docs-website/scripts/generate-docs.ts` to support both distribution models.

For copy-in plugins:

- Derive documentation from the plugin's README rather than npm metadata.
- Keep `https://engineering.pinelab.studio/plugin/vendure-plugin-<name>/` and preserve existing public URLs exactly, including plugins whose npm names differ from their directory names.
- Replace npm installation instructions with copying instructions and a direct GitHub folder link.
- Omit npm version and changelog badges.
- Include plugins in the homepage, sidebar, search and AI resources index.
- Provide a fallback icon for new plugins.
- Exclude copy-in plugins from npm download refreshes.

During migration, prefer the copy-in documentation when both versions exist. Preserve historical npm changelog URLs without maintaining new changelog entries.

Continue generating the philosophy page from root `PHILISOPHY.md`.

## 6. Gradual migration policy

Document this decision process in root `AGENTS.md` and `CODING_STANDARDS.md`:

| Situation | Action |
|---|---|
| New plugin | Always create a copy-in plugin. |
| Small fix to an npm plugin | Keep the existing structure and release process. |
| Substantial change to an npm plugin | Propose migration and obtain confirmation first. |
| Change to a copy-in plugin | Follow the new standards. Never publish. |

### Migration checklist

1. Obtain confirmation from the developer.
2. Move the implementation into `plugins/<name>/`.
3. Remove packaging infrastructure and external repository dependencies.
4. Convert tests to self-contained Node tests.
5. Write the README and AGENTS.md.
6. Verify the plugin works when copied into an independent Vendure project.
7. Deploy updated documentation at the existing URL.
8. Publish one final npm patch whose README directs consumers to the new documentation.
9. Deprecate the npm package with a message linking to that documentation.
10. Remove the obsolete package implementation, preserving historical release information.

Publishing and deprecation remain explicit release operations, not automatic consequences of editing a plugin.

## Definition of done

- Repository instructions consistently describe both plugin models.
- New plugins require no npm package infrastructure.
- Dependency boundaries are automatically enforced.
- CI and the documentation website support both models simultaneously.
- Existing plugins remain unchanged and publishable until individually migrated.

### Tests cover

| Scenario | Expected result | Verification |
|---|---|---|
| Copy a fixture plugin into an independent Vendure project | Registers, works and passes E2E tests without repository files | Integration smoke test |
| Import local files or allowed framework dependencies | Passes | Automated |
| Import or re-export another plugin, shared helper or unsupported dependency | Fails | Automated |
| Existing npm plugin uses shared utilities | Unaffected | Automated |
| PR changes a copy-in plugin | Corresponding Node tests run | CI |
| No copy-in plugins exist | CI and documentation build succeed | Automated |
| Generate copy-in documentation | Existing URL, copy instructions, no npm installation or version badges | Website tests |
| Generate legacy documentation | Existing npm instructions and changelog remain | Website regression tests |
| Both plugin versions exist during migration | One documentation page, showing the copy-in version | Automated |
| Publishing workflow runs | No copy-in plugin is selected | Workflow verification |
