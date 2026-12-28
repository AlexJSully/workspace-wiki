/**
 * Unit tests for extension.ts - Main extension functionality
 * Tests only what is exported from extension.ts (activate, deactivate)
 */
import { DocsReaderManager } from '@docsReader/readerPanel';
import { WikiTreeSource } from '@tree/wikiTreeSource';
import { activate, deactivate } from './extension';
import { ExternalReaders } from './sources/openSource';
import { createMockUri } from './test/mocks';

// Mock the imported modules (vscode is already mocked in setupTests.ts)
// Only the four open handlers are replaced; the command id and default map stay real, so a test
// asserting a command id is asserting the one activate() actually registers rather than a copy.
jest.mock('./controllers/previewController', () => ({
	...jest.requireActual('./controllers/previewController'),
	handleFileClick: jest.fn(),
	openInEditor: jest.fn(),
	openInPreview: jest.fn(),
	openMarkdown: jest.fn(),
}));

jest.mock('./tree/treeProvider', () => ({
	WorkspaceWikiTreeProvider: jest.fn().mockImplementation(() => ({
		refresh: jest.fn(),
		findNodeByUri: jest.fn(),
		dispose: jest.fn(),
	})),
}));

// Only the settings writer is replaced; the rest of the module stays real so that the accessors
// activate() reads settings through are the ones under test.
jest.mock('./utils/configUtils', () => ({
	...jest.requireActual('./utils/configUtils'),
	syncOpenWithToSupportedExtensions: jest.fn(),
}));

describe('extension', () => {
	const mockContext = {
		extensionUri: createMockUri('/extension'),
		subscriptions: [] as any[],
	};

	beforeEach(() => {
		// Reset context and mocks before each test
		mockContext.subscriptions = [];
		jest.clearAllMocks();
	});

	describe('activate', () => {
		it('should set extension context to enabled', () => {
			const vscode = require('vscode');

			activate(mockContext as any);

			expect(vscode.commands.executeCommand).toHaveBeenCalledWith('setContext', 'workspaceWiki:enabled', true);
		});

		it('should create tree view with correct configuration', () => {
			const vscode = require('vscode');

			activate(mockContext as any);

			expect(vscode.window.createTreeView).toHaveBeenCalledWith('workspaceWiki', {
				treeDataProvider: expect.any(Object),
				showCollapseAll: true,
			});
		});

		it('should register all required commands', () => {
			const vscode = require('vscode');

			activate(mockContext as any);

			const registeredCommands = vscode.commands.registerCommand.mock.calls.map((call: any) => call[0]);

			// The whole set, not one `toContain` per id: a command registered under an undefined id
			// satisfies every individual containment check while registering nothing usable.
			expect([...registeredCommands].sort()).toEqual([
				'workspace-wiki.docsReader.copyLink',
				'workspace-wiki.docsReader.copyPath',
				'workspace-wiki.docsReader.editSource',
				'workspace-wiki.docsReader.openInNewTab',
				'workspace-wiki.docsReader.openLinkExternal',
				'workspace-wiki.docsReader.openLinkIntegrated',
				'workspace-wiki.docsReader.openOriginal',
				'workspace-wiki.docsReader.openToSide',
				'workspace-wiki.handleClick',
				'workspace-wiki.openDocsReader',
				'workspace-wiki.openEditor',
				'workspace-wiki.openInDocsReader',
				'workspace-wiki.openMarkdown',
				'workspace-wiki.openPreview',
				'workspace-wiki.openSource',
				'workspace-wiki.refresh',
			]);
		});

		it('should register event listeners for editor changes and configuration changes', () => {
			const vscode = require('vscode');

			activate(mockContext as any);

			expect(vscode.window.onDidChangeActiveTextEditor).toHaveBeenCalled();
			expect(vscode.workspace.onDidChangeConfiguration).toHaveBeenCalled();
		});

		it('should add all disposables to context subscriptions', () => {
			activate(mockContext as any);

			// Should have added multiple disposables (tree provider, tree view, commands, listeners, etc.)
			expect(mockContext.subscriptions.length).toBeGreaterThan(5);
		});

		describe('auto-reveal', () => {
			/**
			 * Activates the extension and returns the registered active-editor callback along with the
			 * tree provider and view it was wired to.
			 *
			 * @param settings Configuration values the handler should read
			 * @returns The callback plus the provider and view doubles
			 */
			function activateAndCaptureRevealHandler(settings: Record<string, unknown>) {
				const vscode = require('vscode');
				const { WorkspaceWikiTreeProvider } = require('./tree/treeProvider');

				vscode.workspace.getConfiguration.mockReturnValue({
					get: (key: string, defaultValue?: unknown) => (key in settings ? settings[key] : defaultValue),
				});

				const treeView = { visible: true, reveal: jest.fn(), onDidChangeVisibility: jest.fn() };
				vscode.window.createTreeView.mockReturnValue(treeView);

				activate(mockContext as any);

				const provider = WorkspaceWikiTreeProvider.mock.results[0].value;
				const handler = vscode.window.onDidChangeActiveTextEditor.mock.calls[0][0];

				return { handler, provider, treeView };
			}

			it('reveals the active file when its extension is supported', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				const activeUri = createMockUri('/workspace-root/docs/guide.md');
				vscode.window.activeTextEditor = { document: { uri: activeUri } };

				const { handler, provider, treeView } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
				});
				provider.findNodeByUri.mockReturnValue({ label: 'Guide' });

				handler();

				// Looked up by URI, not by a path string.
				expect(provider.findNodeByUri).toHaveBeenCalledWith(activeUri);
				expect(treeView.reveal).toHaveBeenCalled();
			});

			it('reveals the file active at start-up when the tree first completes, however long that takes', async () => {
				const vscode = require('vscode');
				const { WorkspaceWikiTreeProvider } = require('./tree/treeProvider');
				vscode.window.activeTextEditor = { document: { uri: createMockUri('/workspace-root/docs/guide.md') } };
				const { provider, treeView } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
				});
				provider.findNodeByUri.mockReturnValue({ label: 'Guide' });
				const source: WikiTreeSource = WorkspaceWikiTreeProvider.mock.calls[0][4];
				// More documents than the first batch holds, so the tree grows before it completes.
				const uris = Array.from({ length: 60 }, (_, index) => createMockUri(`/workspace-root/${index}.md`));
				jest.spyOn(vscode.workspace, 'findFiles').mockResolvedValue(uris);
				const reveals: [boolean, number][] = [];
				source.onDidChange(() => reveals.push([source.complete, treeView.reveal.mock.calls.length]));

				await source.load();
				source.refresh();
				await source.load();

				expect(reveals).toEqual([
					[false, 0],
					[true, 1],
					[true, 1],
				]);
			});

			test.each([
				{
					description: 'another file, not in the wiki, becomes active',
					end: (handler: () => void) => {
						const vscode = require('vscode');
						vscode.window.activeTextEditor = {
							document: { uri: createMockUri('/workspace-root/a.png') },
						};

						handler();
					},
				},
				{
					description: 'the extension is disposed',
					end: () => {
						mockContext.subscriptions.forEach((disposable) => disposable?.dispose?.());
					},
				},
			])('drops a reveal still waiting for its delay when $description', ({ end }) => {
				jest.useFakeTimers();

				try {
					const vscode = require('vscode');
					vscode.window.activeTextEditor = {
						document: { uri: createMockUri('/workspace-root/docs/guide.md') },
					};

					const { handler, provider, treeView } = activateAndCaptureRevealHandler({ autoRevealDelay: 500 });
					provider.findNodeByUri.mockReturnValue({ label: 'Guide' });

					handler();
					end(handler);
					jest.advanceTimersByTime(1000);

					expect(treeView.reveal).not.toHaveBeenCalled();
				} finally {
					jest.useRealTimers();
				}
			});

			it('still reveals the last file when no editor is active by the end of the delay', () => {
				jest.useFakeTimers();

				try {
					const vscode = require('vscode');
					vscode.window.activeTextEditor = {
						document: { uri: createMockUri('/workspace-root/docs/guide.md') },
					};

					const { handler, provider, treeView } = activateAndCaptureRevealHandler({ autoRevealDelay: 500 });
					provider.findNodeByUri.mockReturnValue({ label: 'Guide' });

					handler();
					vscode.window.activeTextEditor = undefined;
					handler();
					jest.advanceTimersByTime(1000);

					expect(treeView.reveal).toHaveBeenCalledTimes(1);
				} finally {
					jest.useRealTimers();
				}
			});

			it('ignores an active file whose extension is not supported', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				vscode.window.activeTextEditor = { document: { uri: createMockUri('/workspace-root/image.png') } };

				const { handler, provider } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
				});

				handler();

				expect(provider.findNodeByUri).not.toHaveBeenCalled();
			});

			it('reveals the active file when an include glob matches it', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				const activeUri = createMockUri('/workspace-root/pkg/doc.go');
				vscode.window.activeTextEditor = { document: { uri: activeUri } };

				const { handler, provider, treeView } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
					includeGlobs: ['doc.go'],
				});
				provider.findNodeByUri.mockReturnValue({ label: 'Doc' });

				handler();

				expect(provider.findNodeByUri).toHaveBeenCalledWith(activeUri);
				expect(treeView.reveal).toHaveBeenCalled();
			});

			it('ignores a file sharing an extension with an include glob but not its name', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				vscode.window.activeTextEditor = {
					document: { uri: createMockUri('/workspace-root/pkg/other.go') },
				};

				const { handler, provider, treeView } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
					includeGlobs: ['doc.go'],
				});
				// The scan never matched this file, so it has no node. The lookup is what establishes
				// that, which is why the assertion is on the reveal rather than on the lookup.
				provider.findNodeByUri.mockReturnValue(undefined);

				handler();

				expect(treeView.reveal).not.toHaveBeenCalled();
			});

			it('reveals a file an include glob reaches through a zero-segment double star', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				// `findFiles` expands `**` to zero or more segments, so `docs/**/*.adoc` scans this file
				// even though nothing sits between `docs` and it.
				const activeUri = createMockUri('/workspace-root/docs/notes.adoc');
				vscode.window.activeTextEditor = { document: { uri: activeUri } };

				const { handler, provider, treeView } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
					includeGlobs: ['docs/**/*.adoc'],
				});
				provider.findNodeByUri.mockReturnValue({ label: 'Notes' });

				handler();

				expect(provider.findNodeByUri).toHaveBeenCalledWith(activeUri);
				expect(treeView.reveal).toHaveBeenCalled();
			});

			it('ignores a file with no include globs configured and an unsupported extension', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				vscode.window.activeTextEditor = {
					document: { uri: createMockUri('/workspace-root/pkg/doc.go') },
				};

				const { handler, provider } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
					includeGlobs: [],
				});

				handler();

				expect(provider.findNodeByUri).not.toHaveBeenCalled();
			});

			it('ignores a file when includeGlobs is not an array of strings', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				vscode.window.activeTextEditor = {
					document: { uri: createMockUri('/workspace-root/pkg/doc.go') },
				};

				const { handler, provider } = activateAndCaptureRevealHandler({
					autoReveal: true,
					autoRevealDelay: 0,
					supportedExtensions: ['md', 'markdown', 'txt'],
					includeGlobs: 'doc.go',
				});

				handler();

				expect(provider.findNodeByUri).not.toHaveBeenCalled();
			});

			it('does nothing when autoReveal is disabled', () => {
				const vscode = require('vscode');
				const { createMockUri } = require('./test/mocks');
				vscode.window.activeTextEditor = { document: { uri: createMockUri('/workspace-root/docs/guide.md') } };

				const { handler, provider } = activateAndCaptureRevealHandler({
					autoReveal: false,
					supportedExtensions: ['md', 'markdown', 'txt'],
				});

				handler();

				expect(provider.findNodeByUri).not.toHaveBeenCalled();
			});
		});

		it('should sync extensions on activation', () => {
			const { syncOpenWithToSupportedExtensions } = require('./utils/configUtils');

			activate(mockContext as any);

			expect(syncOpenWithToSupportedExtensions).toHaveBeenCalled();
		});

		it('should create WorkspaceWikiTreeProvider with correct parameters', () => {
			const vscode = require('vscode');
			const { WorkspaceWikiTreeProvider } = require('./tree/treeProvider');

			activate(mockContext as any);

			expect(WorkspaceWikiTreeProvider).toHaveBeenCalledWith(
				vscode.workspace,
				vscode.TreeItem,
				vscode.TreeItemCollapsibleState,
				vscode.EventEmitter,
				expect.any(WikiTreeSource),
			);
		});
	});

	describe('Docs Reader', () => {
		afterEach(() => {
			jest.restoreAllMocks();
		});

		/**
		 * Activates the extension and returns the Docs Reader manager it created, with spies on the manager calls
		 * the commands and listeners make, and the handler a command id was registered with.
		 */
		function activateReader() {
			const vscode = require('vscode');
			const open = jest.spyOn(DocsReaderManager.prototype, 'open');
			const refresh = jest.spyOn(DocsReaderManager.prototype, 'refresh');
			const handleSave = jest.spyOn(DocsReaderManager.prototype, 'handleSave');

			activate(mockContext as any);

			const managers = mockContext.subscriptions.filter((item) => item instanceof DocsReaderManager);
			const handler = (id: string) =>
				vscode.commands.registerCommand.mock.calls.find((call: any) => call[0] === id)[1];
			return { vscode, managers, open, refresh, handleSave, handler };
		}

		it('creates one Docs Reader manager for the extension and disposes it with the context', () => {
			const { managers } = activateReader();

			expect(managers).toHaveLength(1);
		});

		it('gives the Docs Reader the tree source the sidebar uses', async () => {
			const { WorkspaceWikiTreeProvider } = require('./tree/treeProvider');
			const { managers } = activateReader();
			const source: WikiTreeSource = WorkspaceWikiTreeProvider.mock.calls[0][4];
			const load = jest.spyOn(source, 'load').mockResolvedValue([]);

			await managers[0].getTree();

			expect(load).toHaveBeenCalledTimes(1);
		});

		it('opens the Docs Reader home page', () => {
			const { open, handler } = activateReader();

			handler('workspace-wiki.openDocsReader')();

			expect(open).toHaveBeenCalledWith();
		});

		const PAGE = createMockUri('/workspace-root/docs/a.md');

		it.each([
			{ description: 'a sidebar tree item', argument: { treeNode: { uri: PAGE } }, expected: PAGE },
			{ description: 'a URI', argument: PAGE, expected: PAGE },
			{ description: 'nothing', argument: undefined, expected: undefined },
			{ description: 'something else', argument: { path: '/a.md' }, expected: undefined },
		])('opens the Docs Reader on the page named by $description', ({ argument, expected }) => {
			const { open, handler } = activateReader();

			handler('workspace-wiki.openInDocsReader')(argument);

			expect(open).toHaveBeenCalledWith(expected);
		});

		it('refreshes the Docs Reader with the tree', () => {
			const { refresh, handler } = activateReader();

			handler('workspace-wiki.refresh')();

			expect(refresh).toHaveBeenCalledTimes(1);
		});

		it('refreshes the Docs Reader when a workspaceWiki setting changes, and not for other settings', () => {
			const { vscode, refresh } = activateReader();
			const onChange = vscode.workspace.onDidChangeConfiguration.mock.calls[0][0];

			onChange({ affectsConfiguration: (section: string) => section === 'editor' });
			expect(refresh).not.toHaveBeenCalled();

			onChange({ affectsConfiguration: (section: string) => section === 'workspaceWiki' });
			expect(refresh).toHaveBeenCalledTimes(1);
		});

		it.each([
			{ change: 'a workspace folder is added or removed', event: 'onDidChangeWorkspaceFolders' },
			{ change: 'the workspace becomes trusted', event: 'onDidGrantWorkspaceTrust' },
		])('refreshes the Docs Reader when $change', ({ event }) => {
			const { vscode, refresh } = activateReader();

			vscode.workspace[event].mock.calls[0][0]();

			expect(refresh).toHaveBeenCalledTimes(1);
		});

		it('passes saved documents to the Docs Reader', () => {
			const { vscode, handleSave } = activateReader();
			const onSave = vscode.workspace.onDidSaveTextDocument.mock.calls[0][0];

			onSave({ uri: PAGE });

			expect(handleSave).toHaveBeenCalledWith(PAGE);
		});
	});

	describe('the Docs Reader for other repositories and folders', () => {
		/** Activates the extension with the external Docs Readers' methods spied on. */
		function activateExternal() {
			const vscode = require('vscode');
			const open = jest.spyOn(ExternalReaders.prototype, 'open').mockResolvedValue();
			const refresh = jest.spyOn(ExternalReaders.prototype, 'refresh').mockReturnValue();
			const handleSave = jest.spyOn(ExternalReaders.prototype, 'handleSave').mockResolvedValue();
			activate(mockContext as any);
			const handler = (id: string) =>
				vscode.commands.registerCommand.mock.calls.find((call: any) => call[0] === id)[1];
			return { vscode, open, refresh, handleSave, handler };
		}

		it('asks the user what to open, ignoring anything the command was given', () => {
			const { open, handler } = activateExternal();

			handler('workspace-wiki.openSource')('evil/repo');

			expect(open).toHaveBeenCalledWith();
		});

		it('lists repositories again only when the user refreshes, not when a setting changes', () => {
			const { vscode, refresh, handler } = activateExternal();

			vscode.workspace.onDidChangeConfiguration.mock.calls[0][0]({ affectsConfiguration: () => true });
			handler('workspace-wiki.refresh')();

			expect(refresh.mock.calls).toEqual([[false], [true]]);
		});

		it('passes saved documents to them', () => {
			const { vscode, handleSave } = activateExternal();
			const uri = createMockUri('/elsewhere/a.md');

			vscode.workspace.onDidSaveTextDocument.mock.calls[0][0]({ uri });

			expect(handleSave).toHaveBeenCalledWith(uri);
		});
	});

	describe('deactivate', () => {
		it('should execute without errors', () => {
			expect(() => deactivate()).not.toThrow();
		});

		it('should be a function that can be called', () => {
			expect(typeof deactivate).toBe('function');

			// Should not throw when called
			const result = deactivate();
			expect(result).toBeUndefined();
		});
	});
});
