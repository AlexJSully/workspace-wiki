# Sync Module

The Sync Module keeps the Workspace Wiki tree in sync with the active editor in VS Code. When you switch between files, the corresponding file is automatically highlighted and revealed in the tree view.

## Features

- **Auto-reveal**: Automatically reveals the active file in the tree when you switch editors
- **Configurable delay**: Set a delay before revealing to prevent excessive tree updates
- **Smart filtering**: Only reveals files that are supported by the Workspace Wiki extension
- **Tree expansion**: Automatically expands parent folders to show the active file
- **VS Code web compatible**: Works in both desktop and web versions of VS Code

## Configuration

### `workspaceWiki.autoReveal`

- **Type**: `boolean`
- **Default**: `true`
- **Description**: Enable or disable automatic file revelation in the tree

### `workspaceWiki.autoRevealDelay`

- **Type**: `number` (milliseconds)
- **Default**: `500`
- **Description**: Delay before revealing the active file. Set to 0 for real-time reveal.

## Implementation

```ts
// Listen for active editor changes
const editorChangeListener = vscode.window.onDidChangeActiveTextEditor(() => {
	revealActiveFile();
});

const revealActiveFile = () => {
	const config = vscode.workspace.getConfiguration('workspaceWiki');
	const autoReveal = config.get('autoReveal', true);
	const autoRevealDelay = config.get('autoRevealDelay', 500);

	if (!autoReveal) return;

	const activeEditor = vscode.window.activeTextEditor;
	if (!activeEditor) return;

	// Check if file is supported, by extension or by include pattern
	const activeUri = activeEditor.document.uri;
	const supportedExtensions = config.get('supportedExtensions', ['md', 'markdown', 'mdx', 'txt']);
	const fileExt = getFileExtension(activeUri.path);

	const isSupportedExtension = !!fileExt && supportedExtensions.includes(fileExt);
	const mayBeIncludedByGlob = getIncludeGlobs().length > 0;

	if (!isSupportedExtension && !mayBeIncludedByGlob) return;

	// Reveal with delay
	if (autoRevealDelay > 0) {
		setTimeout(() => doReveal(), autoRevealDelay);
	} else {
		doReveal();
	}
};
```

## Requirements

The sync functionality requires the `TreeDataProvider` to implement:

- `getParent()` method for tree navigation
- `findNodeByUri()` method for lookups
- Node mapping keyed by URI string for O(1) resolution

## Edge Cases

- Membership is settled against the tree the scanner built, not by re-matching an `includeGlobs` pattern. A pattern is a cheap way to skip files that can never be in the tree, so with include patterns configured the check is only that some exist, and `findNodeByUri` decides. Re-matching would reject files the scan did include: the glob `findFiles` understands expands `**` to zero or more path segments, while `matchesGlobPattern` requires at least one
- Respects `excludeGlobs` and `.gitignore` patterns
- Tree view must be visible for revelation to work
- The file open at start-up is revealed once the tree has finished loading
- Matches the active editor by URI, so a file resolves the same on local, remote, and virtual file systems

See also: [Tree Data Provider](./tree-data-provider.md), [Settings](./settings.md)

## Sync Module Sequence

```mermaid
sequenceDiagram
	accTitle: Sync Module Active File Revelation Sequence
	accDescr: Shows the sequence for auto-revealing the active file in the tree - the editor change listener reads autoReveal and autoRevealDelay settings, optionally waits, looks up the node by URI, and calls treeView.reveal if the tree is visible.
	participant VSCode as VS Code Editor
	participant Listener as Editor Change Listener
	participant Config as Config Manager
	participant Tree as Tree Provider
	participant View as Tree View
	VSCode->>Listener: onDidChangeActiveTextEditor
	activate Listener
	Listener->>Config: Get autoReveal Setting
	alt autoReveal disabled
		Listener-->>VSCode: Return
	else autoReveal enabled
		Listener->>Config: Get autoRevealDelay
		alt autoRevealDelay > 0
			Listener->>Listener: Wait (setTimeout)
		end
		Listener->>Tree: findNodeByUri
		alt Node Found & Tree Visible
			Listener->>View: reveal(node)
			View->>VSCode: Highlight & Expand
		end
	end
	deactivate Listener
```

This diagram shows how the sync module listens for active editor changes, checks configuration, and reveals the corresponding file in the tree with optional delay.
