# Agent instructions for Snap Scrape

## Start here

[README](README.md) · [Privacy policy](PRIVACY.md) · [License](LICENSE.md) · [Changelog](CHANGES.md) · [Handoffs](handoffs/README.md)

Run `git status --short` and review the relevant diff before editing. Preserve unrelated changes.

| Task                 | Where to start                                                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image discovery      | Trace the [content script](src/content.ts) and [site adapters](src/adapters/index.ts) into the [gallery](src/gallery.ts). Compare a site-specific case with the generic fallback.                                     |
| Selection and saving | Check [panel state](src/panel/index.ts), [per-tab state](src/worker/tabs.ts) and the [queue](src/worker/queue.ts) together. Test cancellation and retry with a partial batch.                                         |
| Verification         | Use `npm run lint`, `npm test` and `npm run test:browser` as applicable. [The build](scripts/build.mjs) reads `LICENSE.md` and renders the privacy page. [Packaging](scripts/package.mjs) checks the standalone copy. |

## Git permissions

- Leave edits unstaged for review by default. A request to commit authorizes staging and committing the requested work. A request to push also authorizes the necessary commit and a normal push to the requested branch, including `main` when specified.
- Apply permission only to the repositories and changes in the current request. For a multi-project request, check each repository separately. Preserve unrelated staged, unstaged and untracked work.
- Review the diff, run applicable checks and verify the destination before pushing. If the remote advances, inspect the new commits and revalidate the combined result. Verify the remote commit and report CI failures or pending checks.
- Get separate explicit authorization for history rewrites, force pushes, tags, releases, signing, store submissions and deployments. A Git push alone grants none of these permissions.

## Handoff lifecycle

Use the [handoff index](handoffs/README.md) as the source of status. Read the relevant brief and check the current branch before resuming work. Keep one row per brief and update it in the same change as the work.

- **Planned** records a proposal. **In progress** means work has started. **Blocked** names the dependency and what would unblock it.
- **Partial** separates working behaviour from outstanding scope. **Implemented** requires a link to the implementation or delivered document and verification evidence. Record release status separately.
- **Archived** retains the history of a retired or superseded item. Link its replacement or explain why it ended. Reopen the existing item if work resumes.

For a new brief, use `handoffs/<topic>.md`. Record the goal, owning component, current behaviour, remaining work, relevant files, checks and results, and the next concrete action. Keep secrets and personal data out of examples. Use the existing guide directly when it already covers the topic.

## Continuous integration

[CI](.github/workflows/ci.yml) runs on pull requests targeting `main`, pushes to `main` and manual dispatch. Run `python .github/check_docs.py` from the repository root with Python 3.10 or newer to check local file links, JSON examples and handoff coverage.

Use Node.js 24 and `npm ci`. Run `npm run format:check`, `npm run lint`, `npm test`, `npx playwright-core install --with-deps chromium` and `npm run test:browser`. The browser suite builds the extension first.

## Project scope

- Limit edits and automated fixes to this repository unless the request explicitly includes others.
- Keep consecutive JavaScript and TypeScript imports together without blank lines, including type-only imports, side-effect imports, and CommonJS `require()` declarations. Preserve the blank line after the import block.

## UI consistency

- Follow the existing design system and visual conventions.
- Reference similar screens and components before implementing changes.
- Reuse existing components, styles, utilities, and design tokens.
- Maintain consistent colors, typography, spacing, sizing, alignment, borders, corner radii, shadows, and icons.
- Follow established layout, formatting, and interaction patterns.
- Preserve responsive behaviour, accessibility, and interactive states.
- Avoid hardcoded values, arbitrary styling, and unnecessary overrides.
- Do not introduce new visual conventions or redesign unrelated elements unless explicitly requested.
- Verify visual consistency and check for regressions before completing changes.

## TypeScript changes

Whenever you create or edit a `.ts`, `.tsx`, `.mts`, or `.cts` file, run the following steps before handing back the work. Include tests and declaration files. Run commands from the owning package directory.

### Before editing

- Read `package.json`, the applicable `.editorconfig` files, and the project's Prettier and lint configurations. Use the project's package manager, local tools, plugins, and ignore rules.
- Resolve EditorConfig settings per file. Honour nested overrides, test exceptions, and `unset` values. Follow applicable JetBrains `ij_typescript_*` settings for imports, quotes, semicolons, and braces when writing code.

### After editing

1. **Format the changed files.** Run `npm exec --no -- prettier --write` followed by the quoted paths of the TypeScript files you changed. Keep EditorConfig support enabled. Avoid repository-wide writes.
2. **Lint the project.** Run `npm run lint`. If the script is missing, run the configured local linter on the changed files, preserving project flags such as `--type-aware`. Fix issues introduced by your changes. Use `lint:fix` only if it can limit writes to the intended files.
3. **Verify EditorConfig.** Run the project's EditorConfig check script if available, or use a locally installed `editorconfig-checker`. If neither exists, run a local Node.js check against the changed files using their resolved rules. Check encoding, indentation, line endings, trailing whitespace, final newlines, and any active line-length limit. Review IDE-specific rules separately.
4. **Verify formatting.** Run `npm run format:check`. If the script is missing or excludes any changed TypeScript files, run `npm exec --no -- prettier --check` with those paths.

Repeat the checks after any fixes. Review the diff and preserve unrelated edits. Do not weaken rules, add suppressions, or change project settings to make checks pass.

In the final response, briefly report which checks passed, failed, or could not run. Identify any pre-existing failures or conflicting rules separately.

## Documentation and handoff

- Keep the README introduction and navigation above the detailed sections. Preserve section anchors, examples and third-party notices. The bundled policy supports headings, paragraphs and inline HTTPS links.
- Check relative links, heading targets and the final diff. Keep policy wording and licensing terms intact during layout changes.
- Summarize the change, checks run, remaining risks and next step if work is unfinished. Identify the site adapter, selection mode and download outcome tested.

## Commit messages

- For uncommitted work, suggest one commit message.
- Start with a concise, descriptive title summarizing the overall changes.
- Separate the title from the bullet points with a blank line.
- Format supporting details as bullet points using `-`.
- Use concise, imperative language (Add, Fix, Update, Remove, Refactor).
- Use one bullet point per logical change.
- Group related changes together.
- Avoid unnecessary implementation details.
- Include only changes made during the current task.
- Do not include conventional commit prefixes, emojis, trailing periods, or AI attribution.
- Provide the entire commit message in a single code block for easy copying.

### Example

```text
Improve application functionality and simplify the build process

- Add automated build and validation steps
- Update configuration for development and production environments
- Simplify existing functionality and remove duplicate logic
- Update documentation and related instructions
```

## Changelog and release notes

Maintain two changelog files in the project root.

- `CHANGES.md` — Complete GitHub release history without store restrictions.
- `CHANGES_STORE.md` — Concise, user-facing release history formatted for the applicable store.

### During development

- Automatically update both files whenever relevant changes are made.
- Create missing files with `# Changelog` and `## Unreleased`.
- Record pending changes under `## Unreleased`.
- Consolidate related changes and avoid duplicate entries.
- Update existing entries when refining the same feature.
- Remove pending entries for reverted changes.
- Preserve unrelated entries and previously published release history.
- Keep version numbers consistent across both files.
- Never require a separate request to update either changelog.

### GitHub release notes (CHANGES.md)

- Maintain a comprehensive history without character limits.
- Include features, improvements, bug fixes, performance optimizations, security updates, breaking changes, dependency updates, and technical improvements.
- Include relevant architectural, infrastructure, and build changes.
- Document required migration or upgrade steps.
- Use descriptive Markdown bullet points.
- Group changes under the following headings, omitting empty sections.
  - `### Added`
  - `### Improved`
  - `### Fixed`
  - `### Removed`
  - `### Security`
  - `### Breaking Changes`
  - `### Technical Changes`
- Format entries for direct use in GitHub Releases.

### Store release notes (CHANGES_STORE.md)

- Maintain a concise summary of user-facing changes.
- Use short, plain-language bullet points.
- Describe changes from the user's perspective.
- Prioritize significant features, improvements, and bug fixes.
- Exclude internal implementation details, refactoring, tests, formatting, and maintenance unless they directly affect users.
- Avoid technical jargon, promotional language, and unnecessary detail.
- Apply the applicable store's character limits to each version independently.
- Consolidate or shorten entries as necessary without removing details from `CHANGES.md`.
- Keep release notes ready to copy and paste into the applicable store.

### Store-specific requirements

- **Google Play**
  - Maximum 500 Unicode characters per language.
  - Include the appropriate Play Console locale tags on separate lines.
  - Avoid promotional language.

- **Chrome Web Store**
  - Provide a short version heading and concise bullet points.
  - Preserve the existing store listing description.

- **Microsoft Store**
  - Maximum 1,500 characters for the What's New section.
  - Leave the section blank for the first submission.

### When preparing a release

1. Verify the target version against the project's release configuration.
2. If the version is unclear, leave entries under `Unreleased` and report the discrepancy.
3. Compare changes against the last published version when available.
4. Move applicable entries in both files under `## [VERSION] - Draft`.
5. Reuse existing drafts and prevent duplicate version headings.
6. Leave future changes under `## Unreleased`.
7. Verify that both files accurately represent the same release.
8. Validate store character limits, including spaces and line breaks.
9. When publication is confirmed, replace `Draft` with the actual release date in `YYYY-MM-DD` format.
10. Keep releases in reverse chronological order.

### Release restrictions

- Never invent changes, version numbers, or release dates.
- Never automatically increment version numbers.
- Never apply store restrictions to `CHANGES.md`.
- Never modify previously published release history unless explicitly requested.
- Follow [Git permissions](#git-permissions) for commits, pushes and releases.
