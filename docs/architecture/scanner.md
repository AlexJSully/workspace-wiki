# Scanner

The scanner discovers documentation files in the workspace and returns matching URIs. It does not cache metadata or watch for changes.

## Implementation

The Scanner/Indexer is implemented in [`src/scanner/workspaceScanner.ts`](../../src/scanner/workspaceScanner.ts) with the main function `scanWorkspaceDocs()`.

## How It Works

- Uses `workspace.findFiles` to locate files matching supported extensions (for example `.md`, `.markdown`, `.mdx`, `.txt`). Each search walks the whole workspace, so the patterns that are only a file name or an ending are joined into one, such as `{**/*.md,**/*.markdown,**/README,**/readme}`. A pattern with a folder or other glob characters is searched on its own, in parallel, so a malformed one affects no other.
- Puts the files back in the order of the patterns, which decides between equal titles in the tree.
- Tests every filter against the path below the workspace folder, so the folders a workspace sits in never hide its files.
- Searches each `includeGlobs` pattern as well, so a file can be included by name (`doc.go`) without its extension being supported. A pattern containing no `/` is prefixed with `**/` by `toSearchGlob` from [`fileUtils.ts`](../../src/utils/fileUtils.ts), because `findFiles` would otherwise anchor it to the workspace root.
- If Markdown or MDX is a supported extension, also scans for files named `README` (with no extension, case-insensitive) and treats them as Markdown.
- Unless `showIgnoredFiles` is enabled, passes `excludeGlobs` to `findFiles` as its exclude argument and re-checks each result with `matchesGlobPattern` from [`fileUtils.ts`](../../src/utils/fileUtils.ts), then consults the ignore index for `.gitignore` rules.
- Filters hidden files and folders (those starting with a dot) based on the `showHiddenFiles` setting.
- Deduplicates by `uri.toString()`, since patterns overlap by design once include globs are configured.
- Returns matching URIs to the tree provider, which rebuilds the tree on refresh.

File reads and searches arrive through the `WorkspaceLike` seam in [`workspaceLike.ts`](../../src/types/workspaceLike.ts). URI and glob construction uses the `vscode` namespace directly, since `vscode.Uri` and `vscode.RelativePattern` are values rather than injectable behaviour. Neither route reaches a Node built-in, so the scanner behaves identically in the Web Worker extension host.

## File Filtering Logic

1. **Extension Matching**: Includes files with supported extensions
2. **Include Glob Matching**: Also includes files matching an `includeGlobs` pattern, whatever their extension
3. **README (no extension) Matching**: If Markdown or MDX is supported, also includes files named `README` (no extension, case-insensitive) as Markdown
4. **Exclude Pattern Filtering**: Applies `excludeGlobs` as both a search exclusion and a post-filter, unless `showIgnoredFiles` is true
5. **Ignored File Filtering**: Excludes files the ignore index reports as ignored, unless `showIgnoredFiles` is true
6. **Hidden File Filtering**: Excludes files and folders starting with `.` unless `showHiddenFiles` is true
7. **Depth Limiting**: Respects `maxSearchDepth` setting
8. **Deduplication**: Returns each URI once, however many patterns matched it

Steps 3 to 7 apply to every match. An include glob widens what is searched for; it does not exempt a file from what is filtered out.

## Gitignore handling

`.gitignore` rules are resolved by [`buildIgnoreIndex`](../../src/scanner/gitignore.ts) rather than folded into the exclude glob. The exclude argument of `findFiles` accepts a single glob pattern, which cannot express a negation such as `!keep.md`, and a flat glob list also loses the directory scoping and ordering that git's semantics depend on. The index therefore evaluates each candidate URI directly, using the [ignore](https://github.com/kaelzhang/node-ignore) package for pattern matching.

The index reproduces git's behaviour in four respects:

- **Negation**: a later `!pattern` re-includes a file an earlier rule excluded.
- **Parent exclusion**: a file beneath an ignored directory stays ignored, because git never descends into one. `isIgnored` walks each ancestor directory before the file itself and stops at the first ignored ancestor. The answer for each directory is kept for the rest of the scan, so files that share a directory test it once.
- **Nesting**: a `.gitignore` in a subdirectory governs only paths beneath it, and overrides shallower files for those paths.
- **Per-folder scope**: rules are collected and applied per workspace folder, so one root of a multi-root workspace never filters another. A URI is attributed to the workspace folder whose URI is its longest matching prefix, which resolves correctly when one folder is nested inside another.

Discovery searches each folder with a `RelativePattern` and additionally reads `<folder>/.gitignore` directly. The direct read means a host whose `findFiles` does not surface dotfiles degrades to root-level rules rather than silently applying none. A `.gitignore` inside a directory matched by `excludeGlobs` is not discovered, matching git, which would not descend there either.

A `.gitignore` comes with the workspace, and a rule with many `**` takes long to match against a deep path, so two limits differ from git. A rule with more than three `**` is skipped, with a `[WorkspaceWiki]` warning in the console. Only the first 64 levels of a path are tested, so a deeper file is ignored only when one of those folders is.

No index is built for a GitHub repository opened with [another source](./docs-reader.md#other-repositories-and-folders): its listing holds committed files, which `.gitignore` does not affect.

## Depth Calculation

The scanner calculates file depth for the `maxSearchDepth` feature with `workspace.asRelativePath(uri, false)`, then counts the path segments in the result. Depth is measured from the workspace folder that contains the file, so each root of a multi-root workspace is judged on its own terms.

## Example

```ts
const patterns = [
	// One pattern per configured extension
	...supportedExtensions.map((ext) => `**/*.${ext}`),
	// Additionally, if Markdown or MDX is supported, README (no extension)
	'**/README',
	'**/readme',
	// And one per include pattern, normalized so a bare name matches at any depth
	...includeGlobs.map(toSearchGlob),
];
// With includeGlobs set to ['doc.go', 'docs/**/*.adoc'], two searches cover them all
const searches = ['{**/*.md,**/*.markdown,**/*.mdx,**/*.txt,**/README,**/readme,**/doc.go}', 'docs/**/*.adoc'];
await Promise.all(searches.map((search) => workspace.findFiles(search, '{**/node_modules/**,**/.git/**}')));
```

## Testing

[`workspaceScanner.test.ts`](../../src/scanner/workspaceScanner.test.ts) covers filtering, how patterns are joined into searches, the order of the results, settings fallbacks, depth limiting, include-glob normalization, and deduplication; [`gitignore.test.ts`](../../src/scanner/gitignore.test.ts) covers negation, parent exclusion, anchoring, nested overrides, multi-root isolation, the limits on a rule and a path, and virtual file system schemes. Both build their workspace through `createMockWorkspace` in [`mocks.ts`](../../src/test/mocks.ts), which supplies the whole `WorkspaceLike` seam and returns undefined for unset settings so that production fallbacks are the ones under test.

## Edge Cases

- Large repos: Respects `maxSearchDepth` setting.
- Symlinks: Not followed by default.
- Binary files: Skipped.

See also: [Settings Manager](./settings.md)

## Scanner/Indexer Flow

```mermaid
flowchart TD
	accTitle: Scanner File Discovery Flow
	accDescr: Shows the scanning process. The scanner reads configuration, then, in parallel, runs findFiles once for the supported extensions and simple include globs together and once for each other include glob and, unless showIgnoredFiles is enabled, builds an ignore index from the workspace .gitignore files. Every result is filtered the same way, by exclude glob, ignore index, hidden-file rule, and depth, and surviving files are deduplicated by URI before being returned.
	A[Start Scan] --> B[Read Config]
	B -->|Get supportedExtensions| C[Set Extension Patterns]
	B -->|Get includeGlobs| H[Set Include Patterns]
	B -->|Get excludeGlobs| D[Set Exclude Patterns]
	B -->|Check showIgnoredFiles| E{Build ignore index?}
	E -->|Yes| F[buildIgnoreIndex]
	F --> S
	C --> U[Join Simple Patterns]
	H --> U
	U --> G[Find Files]
	D --> G
	G -->|Pattern Matching| I[Get File URIs]
	I -->|README Filter| J[Handle README Matching]
	J --> R{Matches excludeGlobs?}
	R -->|Yes| P[Drop File]
	R -->|No| S{Ignored by .gitignore?}
	S -->|Yes| P
	S -->|No| K{showHiddenFiles?}
	K -->|No| L[Exclude Dot Files]
	K -->|Yes| M[Include All Files]
	L --> N{Depth OK?}
	M --> N
	N -->|No| P
	N -->|Yes| T{Already seen?}
	T -->|Yes| P
	T -->|No| O[Keep File]
	O --> Q[Return Results]
```

This diagram shows the core scanning process: reading configuration, matching extension and include patterns, filtering by exclude globs, `.gitignore` rules, the hidden-file rule, and depth, deduplicating by URI, then returning results.
