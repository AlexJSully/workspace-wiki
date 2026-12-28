# Settings Manager

The Settings Manager reads and applies user configuration for the Workspace Wiki extension.

## Supported Settings

### File Discovery & Filtering

- `workspaceWiki.supportedExtensions`: File types to scan (default: `md`, `markdown`, `mdx`, `txt`).
    - If `md`, `markdown`, or `mdx` is included, files named `README` (no extension, case-insensitive) are also included and treated as Markdown.
- `workspaceWiki.includeGlobs`: File names or glob patterns to include in addition to `supportedExtensions` (default: none), for documentation whose extension should not be scanned wholesale, such as `doc.go`. A pattern containing no `/` matches at any depth. Matches are filtered by `excludeGlobs`, `.gitignore`, the hidden-file rule, and `maxSearchDepth` like every other match; see [Scanner](./scanner.md).
- `workspaceWiki.excludeGlobs`: Glob patterns to exclude files and folders (default: `**/node_modules/**`, `**/.git/**`).
- `workspaceWiki.maxSearchDepth`: Maximum directory depth to search for documentation files (default: `10`).
- `workspaceWiki.showIgnoredFiles`: Show files listed in `.gitignore` and matched by `excludeGlobs` patterns (default: `false`). When `false`, every `.gitignore` in every workspace folder applies, nested files and negation rules included; see [Scanner](./scanner.md).
- `workspaceWiki.showHiddenFiles`: Show hidden files and folders starting with a dot (e.g., `.github`, `.env`) (default: `false`).

### File Opening & Display

- `workspaceWiki.defaultOpenMode`: `preview` or `editor` (default: `preview`).
- `workspaceWiki.openWith`: Commands to use for opening different file types (default: `workspace-wiki.openMarkdown` for `.md`/`.markdown`/`.mdx`, `vscode.open` for `.txt`). `workspace-wiki.openMarkdown` is a command this extension registers, not a VS Code one; it picks the best Markdown surface the running VS Code offers, described in [Preview/Open Controller](./preview-controller.md). An extension with no entry opens with `vscode.open`. Only the user's own settings count: [`readOpenWith`](../../src/controllers/previewController.ts) ignores a workspace's value, trusted or not, since it would choose the command a click runs. The setting has `application` scope, so VS Code also ignores the value a dev container gives it, and applies the user's to every profile.
- `workspaceWiki.directorySort`: How to sort files and folders: `files-first`, `folders-first`, or `alphabetical` (default: `files-first`).

### Title Formatting

- `workspaceWiki.acronymCasing`: Acronyms to preserve proper casing in file titles (default: `HTML`, `CSS`, `JS`, `TS`, `API`, `URL`, `JSON`, `XML`, `HTTP`, `HTTPS`, `REST`, `SQL`, `CSV`, `FHIR`).

### Sync & Auto-Reveal

- `workspaceWiki.autoReveal`: Automatically reveal the active file in the Workspace Wiki tree when the editor changes (default: `true`).
- `workspaceWiki.autoRevealDelay`: Delay in milliseconds before revealing the active file (default: `500`). Set to `0` for immediate reveal.

### Docs Reader

- `workspaceWiki.docsReader.theme`: Look of the [Docs Reader](./docs-reader.md): `vscode` (follows the colour theme), `paper`, `slate`, or `lagoon` (default: `vscode`). High-contrast colour themes always use `vscode`.
- `workspaceWiki.docsReader.customCss`: Stylesheets, as paths relative to the first workspace folder, loaded after the theme (default: none). None load until the workspace [is trusted](#untrusted-workspaces).
- `workspaceWiki.docsReader.logo`: Image for the Docs Reader header and tab, relative to the first workspace folder (default: empty, which searches the workspace for a favicon or logo). A tab can show only `.svg`, `.png`, `.jpg`, `.gif`, or `.webp`, so an `.ico` appears in the header only.
- `workspaceWiki.docsReader.searchShortcut`: Whether `/` moves to the Docs Reader's search box (default: `true`). When `false`, only Ctrl/Cmd+K does.
- `workspaceWiki.docsReader.openOtherSources`: Allow **Open Docs Reader for a Repository or Folder…**, which reads repositories from GitHub over the network (default: `true`). When `false`, the command is hidden, open sources close, and every request is refused. It has `application` scope, so a workspace cannot set it. See [Other repositories and folders](./docs-reader.md#other-repositories-and-folders).

## Untrusted Workspaces

The extension runs in Restricted Mode, with `capabilities.untrustedWorkspaces` in [`package.json`](../../package.json) set to `limited`. VS Code withholds the value an untrusted workspace gives `workspaceWiki.docsReader.customCss`, listed there under `restrictedConfigurations`. The setting loads stylesheets into a page that holds the workspace's local path and may load images over `https:`, so a stylesheet could send that path out.

That alone is not enough, since a path in the user's own settings still names a file the workspace supplies. Until trust, `readerInfo` in [`readerPanel.ts`](../../src/docsReader/readerPanel.ts) loads no custom stylesheet, whoever set it.

When the user grants trust, the `onDidGrantWorkspaceTrust` listener in [`extension.ts`](../../src/extension.ts) refreshes the tree and the Docs Reader.

`workspaceWiki.openWith` in a workspace is ignored even with trust. VS Code before 1.146 checks a setting's scope only under its exact key, so there a dev container that writes `workspaceWiki.openWith.md` still sets a command. The other settings apply without trust: they choose which files are listed, how they are ordered, titled, opened, and revealed, and which built-in theme and workspace image the Docs Reader shows. A workspace cannot set `workspaceWiki.docsReader.openOtherSources` at all.

## Example

```ts
const config = vscode.workspace.getConfiguration('workspaceWiki');
const extensions = config.get<string[]>('supportedExtensions');
```

## How to Change Settings

- Open Command Palette → Preferences: Open Settings (UI)
- Search for "Workspace Wiki"

See also: [Usage/Setup](../usage/setup.md)

## Settings Flow

```mermaid
flowchart TD
	accTitle: Settings Application Flow
	accDescr: Shows how user settings flow from VS Code Settings through the Settings Manager and are applied to each module - Scanner, TreeDataProvider, Preview Controller, Sync Module, and Docs Reader.
	A[User] -->|Updates Settings| B[VS Code Settings]
	B -->|Read by| C[Settings Manager]
	C -->|Applies to| D[Scanner/Indexer]
	C -->|Applies to| E[TreeDataProvider]
	C -->|Applies to| F[Preview/Open Controller]
	C -->|Applies to| G[Sync Module]
	C -->|Applies to| H[Docs Reader]
```

This diagram shows how user settings are read and applied by the Settings Manager to all major modules.
