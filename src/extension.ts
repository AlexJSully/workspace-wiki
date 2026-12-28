import { OPEN_MARKDOWN_COMMAND, handleFileClick, openInEditor, openInPreview, openMarkdown } from '@controllers';
import { DocsReaderManager, registerReaderCommands } from '@docsReader';
import { ExternalReaders, OPEN_SOURCE_COMMAND } from '@sources';
import { WikiTreeSource, WorkspaceWikiTreeProvider } from '@tree';
import { getFileExtension, getIncludeGlobs, syncOpenWithToSupportedExtensions } from '@utils';
import * as vscode from 'vscode';

/**
 * Starts the extension.
 *
 * Registers the Workspace Wiki view, the Docs Reader, and their commands, then wires the listeners that
 * keep both current: active-editor changes drive auto-reveal, any `workspaceWiki` setting change
 * re-syncs `openWith` and refreshes the tree and Docs Reader, a workspace folder added or removed or trust
 * granted refreshes them too, and a saved document re-renders in any Docs Reader tab showing it. Every disposable is
 * pushed onto the context.
 *
 * @param context The extension context whose subscriptions receive each disposable
 */
export function activate(context: vscode.ExtensionContext) {
	// Set context for when the extension is active
	vscode.commands.executeCommand('setContext', 'workspaceWiki:enabled', true);

	// Sync on activation
	syncOpenWithToSupportedExtensions();

	const output = vscode.window.createOutputChannel('Workspace Wiki', { log: true });
	const log = (message: string) => output.info(message);
	const treeSource = new WikiTreeSource(vscode.workspace, log);

	const treeProvider = new WorkspaceWikiTreeProvider(
		vscode.workspace,
		vscode.TreeItem,
		vscode.TreeItemCollapsibleState,
		vscode.EventEmitter,
		treeSource,
	);

	const treeView = vscode.window.createTreeView('workspaceWiki', {
		treeDataProvider: treeProvider,
		showCollapseAll: true,
	});

	// The Docs Reader renders the same documents the tree shows, with navigation and search.
	const readerManager = new DocsReaderManager(context.extensionUri, vscode.workspace, treeSource, log);

	// Repositories and folders other than the workspace each get a Docs Reader of their own.
	const externalReaders = new ExternalReaders(context, log);

	// Sync functionality: reveal active file in tree
	let revealTimeout: ReturnType<typeof setTimeout> | undefined;

	const revealActiveFile = () => {
		const config = vscode.workspace.getConfiguration('workspaceWiki');
		const autoReveal = config.get('autoReveal', true);
		const autoRevealDelay = config.get('autoRevealDelay', 500);

		if (!autoReveal) {
			return;
		}

		const activeEditor = vscode.window.activeTextEditor;
		if (!activeEditor) {
			return;
		}

		// The file a pending reveal is for is no longer the active one.
		clearTimeout(revealTimeout);

		const activeUri = activeEditor.document.uri;

		// Check if this file is supported by our extension, by extension or by include pattern
		const supportedExtensions = config.get('supportedExtensions', ['md', 'markdown', 'mdx', 'txt']) as string[];
		const fileExt = getFileExtension(activeUri.path);

		const isSupportedExtension = !!fileExt && supportedExtensions.includes(fileExt);
		// An include pattern is not re-matched here. `matchesGlobPattern` is stricter than the glob
		// `findFiles` gives the scanner — `**` matches zero path segments there and one or more here —
		// so testing the pattern again would reject files the scan did put in the tree. Membership is
		// settled by `doReveal` below, against the tree itself, which cannot disagree with the scan.
		const mayBeIncludedByGlob = getIncludeGlobs(config).length > 0;

		if (!isSupportedExtension && !mayBeIncludedByGlob) {
			return;
		}

		const doReveal = () => {
			const node = treeProvider.findNodeByUri(activeUri);
			if (node && treeView.visible) {
				Promise.resolve(
					treeView.reveal(node, {
						select: true,
						focus: false,
						expand: true,
					}),
				).catch(() => {
					// Ignore errors - might happen if tree not ready yet
				});
			}
		};

		if (autoRevealDelay > 0) {
			revealTimeout = setTimeout(doReveal, autoRevealDelay);
		} else {
			doReveal();
		}
	};

	const handleClickCommand = vscode.commands.registerCommand('workspace-wiki.handleClick', (uri, defaultCommand) => {
		handleFileClick(uri, defaultCommand);
	});

	const openPreviewCommand = vscode.commands.registerCommand('workspace-wiki.openPreview', (item) => {
		if (item && item.treeNode && item.treeNode.uri) {
			openInPreview(item.treeNode.uri);
		}
	});

	// Takes a bare URI rather than a tree item: `openWith` names it as a command and VS Code passes
	// the URI straight through. Registered here only, like `workspace-wiki.handleClick` — declaring
	// it in `package.json` would offer a URI-less invocation from the command palette.
	const openMarkdownCommand = vscode.commands.registerCommand(OPEN_MARKDOWN_COMMAND, (uri) => {
		if (uri) {
			openMarkdown(uri);
		}
	});

	const openEditorCommand = vscode.commands.registerCommand('workspace-wiki.openEditor', (item) => {
		if (item && item.treeNode && item.treeNode.uri) {
			openInEditor(item.treeNode.uri);
		}
	});

	const refresh = () => {
		treeProvider.refresh();
		readerManager.refresh();
	};

	const refreshCommand = vscode.commands.registerCommand('workspace-wiki.refresh', () => {
		refresh();
		externalReaders.refresh(true);
	});

	const openReaderCommand = vscode.commands.registerCommand('workspace-wiki.openDocsReader', () => {
		readerManager.open();
	});

	// Passes nothing on, so whoever runs the command cannot choose what it opens.
	const openSourceCommand = vscode.commands.registerCommand(OPEN_SOURCE_COMMAND, () => externalReaders.open());

	// Takes a tree item from the sidebar's context menu, or a bare URI from another caller.
	const openInReaderCommand = vscode.commands.registerCommand('workspace-wiki.openInDocsReader', (item) => {
		const uri = item?.treeNode?.uri ?? (typeof item?.scheme === 'string' ? item : undefined);
		readerManager.open(uri);
	});

	// The Docs Reader's right-click menu, acting on the page or link the element right-clicked names.
	const readerContextCommands = registerReaderCommands(readerManager, (reader) => externalReaders.find(reader));

	// A saved document re-renders in any Docs Reader tab showing it, and its search text is re-read.
	const saveListener = vscode.workspace.onDidSaveTextDocument((document) => {
		void readerManager.handleSave(document.uri);
		void externalReaders.handleSave(document.uri);
	});

	// Listen for active editor changes
	const editorChangeListener = vscode.window.onDidChangeActiveTextEditor(() => {
		revealActiveFile();
	});

	// Listen for configuration changes to auto-refresh tree and sync extensions
	const configurationChangeListener = vscode.workspace.onDidChangeConfiguration((event) => {
		// Refresh tree and sync extensions on any workspaceWiki.* setting change
		if (event.affectsConfiguration('workspaceWiki')) {
			syncOpenWithToSupportedExtensions();
			refresh();
			externalReaders.refresh(false);
		}
	});

	const foldersChangeListener = vscode.workspace.onDidChangeWorkspaceFolders(refresh);

	// Trust changes which values are used even when no setting's own value changes.
	const trustListener = vscode.workspace.onDidGrantWorkspaceTrust(refresh);

	// Reveal the currently active file when the tree becomes visible
	const treeVisibilityListener = treeView.onDidChangeVisibility((e) => {
		if (e.visible) {
			revealActiveFile();
		}
	});

	// Initial reveal of active file, once the tree holds every file
	const initialRevealListener = treeSource.onDidChange(() => {
		if (treeSource.complete) {
			initialRevealListener.dispose();
			revealActiveFile();
		}
	});

	context.subscriptions.push(
		output,
		treeProvider,
		treeView,
		handleClickCommand,
		openPreviewCommand,
		openMarkdownCommand,
		openEditorCommand,
		refreshCommand,
		editorChangeListener,
		configurationChangeListener,
		foldersChangeListener,
		trustListener,
		treeVisibilityListener,
		initialRevealListener,
		{ dispose: () => clearTimeout(revealTimeout) },
		readerManager,
		externalReaders,
		openReaderCommand,
		openSourceCommand,
		openInReaderCommand,
		...readerContextCommands,
		saveListener,
	);
}

/**
 * Shuts the extension down.
 *
 * Nothing to do: every disposable was registered on the context, which VS Code disposes itself.
 */
export function deactivate() {}
