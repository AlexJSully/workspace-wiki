# Workspace Wiki

[![VS Code Marketplace](https://vsmarketplacebadges.dev/version/alexjsully.workspace-wiki.svg?label=VS%20Code%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=alexjsully.workspace-wiki)
[![Downloads](https://vsmarketplacebadges.dev/downloads-short/alexjsully.workspace-wiki.svg)](https://marketplace.visualstudio.com/items?itemName=alexjsully.workspace-wiki)
[![Open VSX Version](https://img.shields.io/open-vsx/v/alexjsully/workspace-wiki)](https://open-vsx.org/extension/alexjsully/workspace-wiki)
[![Follow on Twitter](https://img.shields.io/twitter/follow/alexjsully?style=social)](https://twitter.com/alexjsully)
[![GitHub repo size](https://img.shields.io/github/repo-size/AlexJSully/workspace-wiki)](https://github.com/AlexJSully/workspace-wiki)
[![GitHub](https://img.shields.io/github/license/AlexJSully/workspace-wiki)](https://github.com/AlexJSully/workspace-wiki)
[![Build Status](https://github.com/AlexJSully/workspace-wiki/actions/workflows/code-qa-js.yaml/badge.svg)](https://github.com/AlexJSully/workspace-wiki/actions)

Workspace Wiki is a VS Code extension that scans your workspace for documentation files (Markdown, MDX, and plain text by default) and presents them in a sidebar tree view for fast preview and editing. It emphasizes readability, predictable ordering (README/index handling, alphabetical directories), and fast access via preview or edit. It reads the files of your workspace, and it reads a public GitHub repository over the network only when you ask it to.

![Example gif and user flow of the Workspace Wiki extension](https://github.com/AlexJSully/workspace-wiki/blob/main/media/example.gif?raw=true)

## Features

- **Workspace Wiki Tree View:** Discover all documentation files in a single sidebar tree.
- **Smart and Human Readable Title Display**: Automatically converts file names (e.g., `user-guide.md`) to readable titles (`User Guide`)
- **YAML Front Matter Support**: Markdown and MDX files with YAML front matter `title` fields display that title instead of the filename
- **Flexible File Types**: Supports `.md`, `.mdx`, `.txt` and other files with configurable extension filtering
- **Include Files by Name**: Pull in individual documentation files such as `doc.go` by name or pattern, without showing every file that shares their extension
- **Intelligent Ordering**: README files appear first, index files represent their folders, alphabetical sorting for others
- **Acronym Case Preservation:** Technical terms like HTML, CSS, API maintain proper casing in titles.
- **Intelligent File Exclusion:** Respects `.gitignore` patterns, including nested files and negation rules, plus configurable exclude globs to hide unwanted files.
- **Preview & Edit:** By default, single-click opens the best surface for the file type (`workspaceWiki.defaultOpenMode: "preview"`), and double-click opens the source in the full editor.
- **Docs Reader:** Read your docs in an editor tab, with a navigation tree, breadcrumbs, an "On this page" outline, and full-text search. Markdown (with Mermaid diagrams), HTML, source files, and images are rendered; the header shows your workspace name and logo. Works in VS Code for the Web too.
- **Other Repositories and Folders:** Read a public GitHub repository, or a folder outside your workspace, in the Docs Reader without cloning or opening it.
- **Refresh:** Update the tree and the Docs Reader on demand with the Refresh action; it also re-scans automatically when `workspaceWiki` settings change or a workspace folder is added or removed.
- **Configurable:** Supported file types, excludes, open modes, and title formatting are configurable via settings.
- **Multi-root Support:** Works with multi-root workspaces, scoping each folder's `.gitignore` rules and search depth to that folder.
- **Privacy:** No telemetry, no cloud sync, no sign-in. The extension contacts GitHub only for repositories you open, and [one setting](#workspacewikidocsreaderopenothersources) turns that off.

## Requirements

- VS Code 1.105.0+

## Extension Settings

This extension contributes the following settings under the `workspaceWiki` namespace:

### File Discovery & Filtering

#### `workspaceWiki.supportedExtensions`

Array of file extensions to include in the workspace wiki (default: `md`, `markdown`, `mdx`, `txt`).

**Special Case:** If `md`, `markdown`, or `mdx` is included, files named `README` (with no extension, case-insensitive) are also included and treated as Markdown.

```json
{
	"workspaceWiki.supportedExtensions": ["md", "markdown", "mdx", "txt", "html", "pdf"]
}
```

#### `workspaceWiki.includeGlobs`

File names or glob patterns to include **in addition to** `supportedExtensions` (default: none). Use this when a single file is documentation but its extension is not: adding `go` to `supportedExtensions` would show every Go source file, while `doc.go` here shows only that file.

A pattern containing no `/` matches at any depth; a pattern with a `/` is matched as written.

```json
{
	"workspaceWiki.includeGlobs": ["doc.go", "*.guide.ts", "docs/notes/*.adoc", "CHANGELOG"]
}
```

Included files are filtered exactly like extension matches: `excludeGlobs`, `.gitignore`, the hidden-file rule, and `maxSearchDepth` all still apply. Their titles come from the file name, since front matter is read only from Markdown and MDX files.

#### `workspaceWiki.excludeGlobs`

Glob patterns to exclude from scanning (default: `**/node_modules/**`, `**/.git/**`). Your list replaces the default rather than adding to it, so include the default patterns in your list if you still want them applied. Files listed in your `.gitignore` files are also left out unless `workspaceWiki.showIgnoredFiles` is `true`.

```json
{
	"workspaceWiki.excludeGlobs": [
		"**/node_modules/**",
		"**/.git/**",
		"**/dist/**",
		"**/build/**",
		"**/coverage/**",
		"**/.next/**"
	]
}
```

#### `workspaceWiki.maxSearchDepth`

Maximum folder depth to scan (default: 10). If you have a large repository, you may want to adjust this value to best suit your performance needs and workspace/codebase structure.

```json
{
	"workspaceWiki.maxSearchDepth": 15
}
```

#### `workspaceWiki.showIgnoredFiles`

Show files listed in .gitignore and excludeGlobs (default: false).

#### `workspaceWiki.showHiddenFiles`

Show hidden files and folders (those starting with a dot, e.g. .github, .env) in the Workspace Wiki tree (default: false).

### File Opening & Display

#### `workspaceWiki.defaultOpenMode`

Default mode for opening files: "preview" or "editor" (default: "preview").

#### `workspaceWiki.openWith`

Commands to use for opening different file types. This supports adding other extensions' commands for specialized previews.

Set this in your user settings. A value in a workspace's or dev container's settings is ignored, even once you trust the workspace, so a folder cannot choose the command a click runs. The setting applies to all your VS Code profiles.

Any extension you add here that is not already in `supportedExtensions` is added to it, and the updated list is written to your workspace settings.

```json
{
	"workspaceWiki.openWith": {
		"md": "workspace-wiki.openMarkdown",
		"markdown": "workspace-wiki.openMarkdown",
		"mdx": "workspace-wiki.openMarkdown",
		"txt": "vscode.open",
		"pdf": "vscode.open",
		"html": "otherExtension.preview"
	}
}
```

##### How Markdown files open

`workspace-wiki.openMarkdown` is the default for Markdown, and picks the best surface the running VS Code offers:

1. **Markdown Editor:** VS Code's built-in rendered, in-place-editable Markdown surface, added in VS Code 1.131. It claims `.md` files, and from VS Code 1.146 `.markdown` and other Markdown extensions too.
2. **Markdown Preview** (`markdown.showPreview`), used for files the Markdown Editor does not claim, such as `.mdx` and an extensionless `README`, and on any VS Code that predates the Markdown Editor.
3. **A plain open** (`vscode.open`), which follows whatever your `workbench.editorAssociations` says, when neither of the above is available.

To always use the read-only preview instead, set the extensions you care about back to `markdown.showPreview`:

```json
{
	"workspaceWiki.openWith": {
		"md": "markdown.showPreview"
	}
}
```

#### `workspaceWiki.directorySort`

How to sort files and folders within directories. Options are:

- `files-first`: Show files before folders
- `folders-first`: Show folders before files
- `alphabetical`: Sort files and folders alphabetically

```json
{
	"workspaceWiki.directorySort": "folders-first"
}
```

### Title Formatting

#### `workspaceWiki.acronymCasing`

Array of acronyms to preserve proper casing in file titles.

```json
{
	"workspaceWiki.acronymCasing": [
		"HTML",
		"CSS",
		"JS",
		"TS",
		"API",
		"URL",
		"JSON",
		"XML",
		"HTTP",
		"HTTPS",
		"REST",
		"SQL",
		"CSV",
		"FHIR"
	]
}
```

### Sync & Auto-Reveal

#### `workspaceWiki.autoReveal`

Automatically reveal the active file in the Workspace Wiki tree when the editor changes (default: true).

#### `workspaceWiki.autoRevealDelay`

Delay in milliseconds before revealing the active file in the tree (default: 500).

```json
{
	"workspaceWiki.autoRevealDelay": 1000
}
```

### Docs Reader

#### `workspaceWiki.docsReader.theme`

Look of the Docs Reader (default: `vscode`, which follows your colour theme). `paper` is light with a blue accent, `slate` is dark, and `lagoon` is light under a teal header. High-contrast colour themes always use `vscode`.

#### `workspaceWiki.docsReader.customCss`

Stylesheets, as paths relative to the first workspace folder, loaded after the theme (default: none). None load until you [trust the workspace](https://code.visualstudio.com/docs/editing/workspaces/workspace-trust), even ones in your user settings. Override the `--wiki-*` variables on `.wiki` to restyle the Docs Reader:

```json
{
	"workspaceWiki.docsReader.customCss": ["docs/wiki.css"]
}
```

```css
.wiki {
	--wiki-accent: #8a3ffc;
	--wiki-content-width: 52rem;
}
```

#### `workspaceWiki.docsReader.logo`

Image shown beside the workspace name in the Docs Reader header and on its tab, relative to the first workspace folder (default: empty). When empty, the Docs Reader uses a `favicon`, `logo`, `icon`, or `apple-touch-icon` file it finds in the workspace, such as `public/favicon.ico` or `favicon-32x32.png`.

VS Code can only draw `.svg`, `.png`, `.jpg`, `.gif`, or `.webp` images on a tab, so an `.ico` appears in the header only, and the tab uses one of those images if the workspace has one. Without one, or when the workspace is not on a local or remote file system, as in VS Code for the Web, the tab shows the Workspace Wiki icon.

#### `workspaceWiki.docsReader.searchShortcut`

Move to the Docs Reader's search box when you press `/` (default: `true`). Turn it off if speech input or a stray key press triggers it. Ctrl+K, or Cmd+K on macOS, still works.

#### `workspaceWiki.docsReader.openOtherSources`

Allow **Open Docs Reader for a Repository or Folder…** (default: `true`). The repository option reads from GitHub over the network. When `false`, the command is hidden, any repository or folder it opened closes, and every request is refused. It is a user setting, so a workspace cannot change it.

## Using the Docs Reader

Click the book icon in the Workspace Wiki view's title bar, or run **Workspace Wiki: Open Docs Reader**, to read your docs. Right-click a wiki file in the sidebar, the Explorer, or its editor tab and choose **Open in Docs Reader** to open it there.

- **Navigate:** click a page to read it; middle-click or Ctrl/Cmd+click to open it in a new tab; double-click it in the navigation to edit its file.
- **Search:** press `/` or Ctrl/Cmd+K, type to jump to a page by title, or press Enter to search the text of every page.
- **Open the file:** use **Open preview** or **Edit source** under the page title, or right-click a page for **Open in New Tab**, **Open to the Side**, **Open Original File**, **Edit Source**, and **Copy Relative Path**.
- **External links:** a click opens the link the way VS Code opens external links, normally in your default browser; a middle click on a web link opens it in a new tab of VS Code's integrated browser, or the Simple Browser where VS Code has no integrated browser, and otherwise in your default browser.

PDFs, Office documents, and other binary files are not rendered; their page offers to open the file in its own editor.

### Reading another repository or folder

Run **Workspace Wiki: Open Docs Reader for a Repository or Folder…** and choose one:

- **GitHub repository…** takes `owner/name`, `owner/name@branch`, `owner/name/folder`, or a `github.com` address. Only public repositories open. To read a private one, clone it and open its folder.
- **Folder on disk…** takes any folder on your computer, or on the SSH, WSL, or dev container machine VS Code is connected to.

These pages are not yours, so the Docs Reader is careful with them:

- **Images do not load** until you click **Load media**, once per page. Images from other sites never load.
- **Links that leave the wiki ask first**, showing the address that opens. An address longer than 500 characters is cut short, and the question says how many characters are missing.
- **Nothing is cloned or saved to disk.** The text read for a search is held in memory, at most until you close the source's tabs. The last five sources you opened are remembered on your computer, and the same command can clear them.

For a repository, the extension sends read-only requests to `api.github.com` and `raw.githubusercontent.com`: for the file list, for each page and image you load, and for up to 300 pages the first time you search after opening or refreshing. GitHub receives your IP address and the names of the repository and files. No account, token, or cookie is sent.

### Renaming settings and keybindings from 1.3.0

Version 1.3.0 called the Docs Reader the Wiki Site. The settings and commands from that version have no effect until you rename them:

- In your settings, change `workspaceWiki.site.` to `workspaceWiki.docsReader.`.
- In your keybindings, change `workspace-wiki.openSite` to `workspace-wiki.openDocsReader`, `workspace-wiki.openInSite` to `workspace-wiki.openInDocsReader`, and `workspace-wiki.site.` to `workspace-wiki.docsReader.`.

**Enjoy using Workspace Wiki!**
