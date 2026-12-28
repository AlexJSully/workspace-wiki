# Setup

This guide explains how to install and configure the Workspace Wiki extension.

## Installation

### From VS Code Marketplace

1. Open VS Code and go to the Extensions view (`Ctrl+Shift+X` or `Cmd+Shift+X`).
2. Search for `Workspace Wiki` and click Install.
3. Reload VS Code if prompted.

**Direct Link:** [VS Code Marketplace - Workspace Wiki](https://marketplace.visualstudio.com/items?itemName=alexjsully.workspace-wiki)

### In the browser

The same installation steps apply in VS Code for the Web (vscode.dev, github.dev). [`package.json`](../../package.json) declares a `browser` entry point, so the browser editor loads the extension into its Web Worker extension host.

### Running from source in a browser

`npm run run-in-browser` builds both bundles and opens the browser editor against the [`example`](../../example/README.md) workspace. To attach a debugger instead, use the "Run Web Extension" configuration in [`launch.json`](../../.vscode/launch.json), which starts the Web Worker extension host with debugging enabled.

### Debugging in a desktop window

The "Run Extension" configuration in [`launch.json`](../../.vscode/launch.json) sets `autoAttachChildProcesses`, and a launch configuration of your own needs it too. VS Code 1.151 on macOS loads the system certificates in a worker thread before an extension's first request. Under the debugger that thread waits until the debugger attaches to it, so without the setting opening a repository fails after 30 seconds with "It took too long to connect to GitHub". `autoAttachSmartPattern` keeps the debugger off the processes other extensions start.

## Configuration

The extension works out-of-the-box, but you can customize it via settings:

- `workspaceWiki.supportedExtensions`: File types to include (default: `md`, `markdown`, `mdx`, `txt`).
- `workspaceWiki.includeGlobs`: File names or patterns to include beyond those extensions, such as `doc.go` or `*.guide.ts` (default: none).
- `workspaceWiki.excludeGlobs`: Glob patterns to exclude (e.g., `**/node_modules/**`).
- `workspaceWiki.directorySort`: How to sort files and folders (default: `files-first`).
- `workspaceWiki.openWith`: Commands to use for opening different file types. Only your user settings count: a workspace's or dev container's value is ignored.
- `workspaceWiki.maxSearchDepth`: Maximum directory depth to search (default: `10`).
- `workspaceWiki.autoReveal`: Auto-reveal active file in tree (default: `true`).
- `workspaceWiki.autoRevealDelay`: Delay before revealing active file in milliseconds (default: `500`).
- `workspaceWiki.showIgnoredFiles`: Show files/folders listed in .gitignore and excludeGlobs (default: `false`).
- `workspaceWiki.showHiddenFiles`: Show hidden files and folders (those starting with a dot, e.g. `.github`, `.env`) in the Workspace Wiki tree, unless excluded by .gitignore or excludeGlobs (default: `false`).

To change settings:

1. Open Command Palette (`Ctrl+Shift+P` or `Cmd+Shift+P`).
2. Type `Preferences: Open Settings (UI)`.
3. Search for `Workspace Wiki`.

### File exclusion

Files are left out of the tree when they match any of these:

1. **Exclude patterns:** the patterns in `workspaceWiki.excludeGlobs`, which default to `**/node_modules/**` and `**/.git/**`. Your list replaces the default rather than adding to it, so include the default patterns in your list if you still want them applied.
2. **`.gitignore` rules:** the `.gitignore` files in each workspace folder, nested files and `!` negation patterns included. See [Gitignore handling](../architecture/scanner.md#gitignore-handling) for how the rules are applied.

Set `workspaceWiki.showIgnoredFiles` to `true` to show files matched by `.gitignore` or `excludeGlobs`. Hidden files and folders, those starting with a dot such as `.git`, are left out separately; set `workspaceWiki.showHiddenFiles` to `true` to show them.

## Example Settings

```json
{
	"workspaceWiki.supportedExtensions": ["md", "markdown", "mdx", "txt"],
	"workspaceWiki.includeGlobs": ["doc.go", "*.guide.ts"],
	"workspaceWiki.excludeGlobs": ["**/node_modules/**", "**/.git/**"],
	"workspaceWiki.directorySort": "files-first",
	"workspaceWiki.autoReveal": true,
	"workspaceWiki.autoRevealDelay": 500,
	"workspaceWiki.showHiddenFiles": false
}
```
