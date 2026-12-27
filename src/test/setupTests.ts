// The `vscode` module only exists inside the extension host, so Jest needs a stand-in. `Uri` is
// the real implementation from `vscode-uri`, and `workspace.fs` reads from disk, so the front
// matter path is exercised rather than stubbed.
jest.mock(
	'vscode',
	() => {
		// Required inside the factory: jest.mock is hoisted above imports.
		const nodeFs = require('fs');
		const { URI, Utils } = require('vscode-uri');

		/**
		 * A webview panel as `createWebviewPanel` returns it. Records what the host posts and exposes
		 * `receive`, which plays a message from the webview into the handler the host registered.
		 */
		const createMockWebviewPanel = (viewType: string, title: string) => {
			const disposeListeners: (() => void)[] = [];
			let disposed = false;
			const webview = {
				html: '',
				cspSource: 'vscode-webview://test',
				asWebviewUri: jest.fn((uri: any) =>
					URI.from({
						scheme: 'https',
						authority: 'file+.vscode-resource.vscode-cdn.net',
						path: uri.path,
					}),
				),
				postMessage: jest.fn(async (message: unknown) => {
					if (!disposed) {
						panel.posted.push(message);
					}
					return !disposed;
				}),
				onDidReceiveMessage: jest.fn((listener: (message: unknown) => unknown) => {
					panel.receive = listener;
					return { dispose: jest.fn() };
				}),
			};
			const panel: any = {
				viewType,
				title,
				iconPath: undefined,
				visible: true,
				posted: [] as unknown[],
				receive: (_message: unknown) => undefined,
				// VS Code throws here once the panel is closed, while the webview itself only drops messages.
				get webview() {
					if (disposed) {
						throw new Error('Webview is disposed');
					}
					return webview;
				},
				reveal: jest.fn(),
				onDidDispose: jest.fn((listener: () => void) => {
					disposeListeners.push(listener);
					return { dispose: jest.fn() };
				}),
				dispose: jest.fn(() => {
					disposed = true;
					disposeListeners.forEach((listener) => listener());
				}),
			};
			return panel;
		};

		return {
			commands: {
				executeCommand: jest.fn(),
				getCommands: jest.fn(async () => [] as string[]),
				registerCommand: jest.fn().mockReturnValue({ dispose: jest.fn() }),
			},
			workspace: {
				findFiles: jest.fn(),
				fs: {
					readFile: jest.fn(async (uri: any) => {
						try {
							return new Uint8Array(nodeFs.readFileSync(uri.fsPath));
						} catch (error: any) {
							// Surface the code VS Code's FileSystemError would use, so production
							// code's "missing file is not an error" branch is exercised for real.
							if (error?.code === 'ENOENT') {
								const notFound: any = new Error(`File not found: ${uri.toString()}`);
								notFound.code = 'FileNotFound';
								throw notFound;
							}
							throw error;
						}
					}),
					readDirectory: jest.fn(async (uri: any) =>
						nodeFs
							.readdirSync(uri.fsPath, { withFileTypes: true })
							.map((entry: any) => [
								entry.name,
								entry.isSymbolicLink() ? 64 : entry.isDirectory() ? 2 : 1,
							]),
					),
					stat: jest.fn(async (uri: any) => {
						const stats = nodeFs.lstatSync(uri.fsPath);
						return { type: stats.isSymbolicLink() ? 64 : stats.isDirectory() ? 2 : 1, size: stats.size };
					}),
				},
				// No settings defaults here: they would duplicate package.json and mask the production
				// fallbacks under test. Callers get whatever default they pass to `get`.
				getConfiguration: jest.fn().mockReturnValue({
					get: jest.fn().mockImplementation((_key: string, defaultValue?: any) => defaultValue),
				}),
				workspaceFolders: [{ uri: URI.file('/workspace-root'), name: 'workspace-root', index: 0 }],
				asRelativePath: jest.fn((pathOrUri: any, _includeWorkspaceFolder?: boolean) => {
					const path = typeof pathOrUri === 'string' ? pathOrUri : pathOrUri.path;
					return path.replace(/^\/workspace-root\/?/, '');
				}),
				getWorkspaceFolder: jest.fn(() => undefined),
				onDidChangeConfiguration: jest.fn().mockReturnValue({ dispose: jest.fn() }),
				onDidChangeWorkspaceFolders: jest.fn().mockReturnValue({ dispose: jest.fn() }),
				onDidGrantWorkspaceTrust: jest.fn().mockReturnValue({ dispose: jest.fn() }),
				isTrusted: true,
				onDidSaveTextDocument: jest.fn().mockReturnValue({ dispose: jest.fn() }),
				name: 'workspace-root',
			},
			env: {
				openExternal: jest.fn(async () => true),
				clipboard: { writeText: jest.fn(async () => undefined) },
			},
			ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2 },
			ProgressLocation: { Notification: 15 },
			FileType: { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 },
			// Starts empty so a test that reads a contribution has to install the extension it expects,
			// rather than inheriting one and passing for the wrong reason. `setMockExtensions` sets it.
			extensions: {
				all: [] as unknown[],
			},
			window: {
				createOutputChannel: jest.fn(() => ({ info: jest.fn(), dispose: jest.fn() })),
				showErrorMessage: jest.fn(),
				showInformationMessage: jest.fn(async () => undefined),
				showWarningMessage: jest.fn(async () => undefined),
				showQuickPick: jest.fn(async () => undefined),
				showInputBox: jest.fn(async () => undefined),
				showOpenDialog: jest.fn(async () => undefined),
				withProgress: jest.fn(async (_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
					task(
						{ report: jest.fn() },
						{ onCancellationRequested: jest.fn().mockReturnValue({ dispose: jest.fn() }) },
					),
				),
				registerTreeDataProvider: jest.fn(),
				createWebviewPanel: jest.fn(createMockWebviewPanel),
				createTreeView: jest.fn().mockReturnValue({
					visible: true,
					reveal: jest.fn(),
					onDidChangeVisibility: jest.fn().mockReturnValue({ dispose: jest.fn() }),
				}),
				activeTextEditor: {
					document: {
						uri: URI.file('/test/file.md'),
					},
				},
				onDidChangeActiveTextEditor: jest.fn().mockReturnValue({ dispose: jest.fn() }),
			},
			TreeItem: jest.fn().mockImplementation((label, state) => ({
				label,
				collapsibleState: state,
			})),
			TreeItemCollapsibleState: {
				None: 0,
				Collapsed: 1,
				Expanded: 2,
			},
			EventEmitter: class {
				private readonly listeners = new Set<(event: unknown) => void>();
				readonly event = (listener: (event: unknown) => void) => {
					this.listeners.add(listener);
					return { dispose: () => this.listeners.delete(listener) };
				};
				fire(event: unknown) {
					this.listeners.forEach((listener) => listener(event));
				}
				dispose() {
					this.listeners.clear();
				}
			},
			RelativePattern: jest.fn().mockImplementation(function (this: any, base: any, pattern: string) {
				this.baseUri = typeof base === 'string' ? URI.file(base) : (base.uri ?? base);
				this.base = this.baseUri.path;
				this.pattern = pattern;
			}),
			Uri: {
				file: jest.fn(URI.file),
				parse: jest.fn(URI.parse),
				joinPath: jest.fn(Utils.joinPath),
				from: jest.fn(URI.from),
			},
		};
	},
	{ virtual: true },
);
