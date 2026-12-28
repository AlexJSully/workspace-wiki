import { matchesGlobPattern } from '@utils';
import { OPEN_MARKDOWN_COMMAND } from '../controllers';
import { scanWorkspaceDocs } from '../scanner';
import { createMockUri, createMockWorkspace as createSharedMockWorkspace } from '../test/mocks';
import { buildTree } from '../tree/buildTree';
import { WorkspaceWikiTreeProvider } from '../tree/treeProvider';
import { WikiTreeSource } from '../tree/wikiTreeSource';

// The scanner and tree builder are stubbed so these cases can drive `createTreeItem` with an exact
// node shape. Both are covered by their own suites, and `createRealProvider` below runs the
// three together unmocked, which is what catches a fixture drifting from real buildTree output.
jest.mock('../scanner', () => ({
	scanWorkspaceDocs: jest.fn(),
}));

jest.mock('../tree/buildTree', () => ({
	buildTree: jest.fn(),
}));

const mockScanWorkspaceDocs = scanWorkspaceDocs as jest.MockedFunction<typeof scanWorkspaceDocs>;
const mockBuildTree = buildTree as jest.MockedFunction<typeof buildTree>;

// Mock TreeNode interface for testing
interface MockTreeNode {
	type: 'file' | 'folder';
	name: string;
	title: string;
	path: string;
	uri: any;
	children?: MockTreeNode[];
	isIndex?: boolean;
	isReadme?: boolean;
	description?: string;
}

// Mock implementations
const createMockTreeItem = (label: string, collapsibleState: any) => ({
	label,
	collapsibleState,
	tooltip: '',
	resourceUri: undefined,
	contextValue: undefined,
	command: undefined,
});

const createMockEventEmitter = () => ({
	event: jest.fn(),
	fire: jest.fn(),
	dispose: jest.fn(),
});

const createMockWorkspace = (config: any = {}) => createSharedMockWorkspace(config, { files: () => [] });

describe('WorkspaceWikiTreeProvider', () => {
	let provider: WorkspaceWikiTreeProvider;
	let mockWorkspace: any;
	let mockTreeItem: any;
	let mockCollapsibleState: any;
	let mockEventEmitter: any;

	beforeEach(() => {
		jest.clearAllMocks();

		mockWorkspace = createMockWorkspace();
		mockTreeItem = jest.fn().mockImplementation(createMockTreeItem);
		mockCollapsibleState = {
			None: 0,
			Collapsed: 1,
			Expanded: 2,
		};
		mockEventEmitter = jest.fn().mockImplementation(createMockEventEmitter);

		provider = new WorkspaceWikiTreeProvider(mockWorkspace, mockTreeItem, mockCollapsibleState, mockEventEmitter);
	});

	describe('constructor', () => {
		it('should initialize provider with required dependencies', () => {
			expect(provider).toBeDefined();
			expect(provider.onDidChangeTreeData).toBeDefined();
		});

		it('should create event emitter for tree data changes', () => {
			expect(mockEventEmitter).toHaveBeenCalled();
		});
	});

	describe('getChildren', () => {
		it('should return children for a specific element', async () => {
			const mockNode: MockTreeNode = {
				type: 'folder',
				name: 'docs',
				title: 'Docs',
				path: '/workspace-root/docs',
				uri: createMockUri('/workspace-root/docs'),
				children: [
					{
						type: 'file',
						name: 'test.md',
						title: 'Test',
						path: '/workspace-root/docs/test.md',
						uri: createMockUri('/workspace-root/docs/test.md'),
					},
				],
			};

			const mockElement = { treeNode: mockNode };
			const result = await provider.getChildren(mockElement);

			expect(result).toHaveLength(1);
			expect(mockTreeItem).toHaveBeenCalledWith('Test', mockCollapsibleState.None);
		});

		it('should return root level items when no element provided', async () => {
			const mockUris = [createMockUri('/workspace-root/test.md')];
			const mockTreeData: MockTreeNode[] = [
				{
					type: 'file',
					name: 'test.md',
					title: 'Test',
					path: '/workspace-root/test.md',
					uri: mockUris[0],
				},
			];

			mockScanWorkspaceDocs.mockResolvedValue(mockUris);
			mockBuildTree.mockResolvedValue(mockTreeData);

			const result = await provider.getChildren();

			expect(mockScanWorkspaceDocs).toHaveBeenCalledWith(mockWorkspace);
			expect(mockBuildTree).toHaveBeenCalledWith(mockUris, 'files-first', [], mockUris, expect.any(Map));
			expect(result).toHaveLength(1);
		});

		it('should use configuration for directory sort and acronyms', async () => {
			const mockConfig = {
				directorySort: 'folders-first',
				acronymCasing: ['API', 'REST'],
			};
			mockWorkspace = createMockWorkspace(mockConfig);
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockUris = [createMockUri('/workspace-root/test.md')];
			mockScanWorkspaceDocs.mockResolvedValue(mockUris);
			mockBuildTree.mockResolvedValue([]);

			await provider.getChildren();

			expect(mockBuildTree).toHaveBeenCalledWith(
				mockUris,
				'folders-first',
				['API', 'REST'],
				mockUris,
				expect.any(Map),
			);
		});

		it('should handle workspace without getConfiguration method', async () => {
			const simpleWorkspace = createSharedMockWorkspace({}, { files: () => [] });
			delete simpleWorkspace.getConfiguration;
			provider = new WorkspaceWikiTreeProvider(
				simpleWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockUris = [createMockUri('/workspace-root/test.md')];
			mockScanWorkspaceDocs.mockResolvedValue(mockUris);
			mockBuildTree.mockResolvedValue([]);

			await provider.getChildren();

			expect(mockBuildTree).toHaveBeenCalledWith(mockUris, 'files-first', [], mockUris, expect.any(Map));
		});

		it('should build node map after getting root children', async () => {
			const mockTreeData: MockTreeNode[] = [
				{
					type: 'file',
					name: 'test.md',
					title: 'Test',
					path: '/workspace-root/test.md',
					uri: createMockUri('/workspace-root/test.md'),
				},
			];

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue(mockTreeData);

			await provider.getChildren();

			// Test that node map is built by checking findNodeByUri
			const foundNode = provider.findNodeByUri(createMockUri('/workspace-root/test.md'));
			expect(foundNode).toBeDefined();
		});
	});

	describe('growing tree', () => {
		const page = (name: string): MockTreeNode => ({
			type: 'file',
			name,
			title: name,
			path: name,
			uri: createMockUri(`/workspace-root/${name}`),
		});

		it('shows the first documents, then asks VS Code for the root again when there are more', async () => {
			const uris = Array.from({ length: 60 }, (_, index) => createMockUri(`/workspace-root/${index}.md`));
			let finish = () => {};
			mockScanWorkspaceDocs.mockResolvedValue(uris);
			mockBuildTree.mockResolvedValueOnce([page('a.md')] as any).mockImplementationOnce(async () => {
				await new Promise<void>((resolve) => {
					finish = resolve;
				});
				return [page('a.md'), page('b.md')] as any;
			});

			expect(await provider.getChildren()).toHaveLength(1);
			const { fire } = mockEventEmitter.mock.results.at(-1).value;
			fire.mockClear();
			finish();
			await new Promise((resolve) => setImmediate(resolve));

			expect(fire).toHaveBeenCalledTimes(1);
			expect(await provider.getChildren()).toHaveLength(2);
			expect(mockScanWorkspaceDocs).toHaveBeenCalledTimes(1);
		});

		it('adds no listener for each request of an empty wiki once it is loaded', async () => {
			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([]);
			const source = new WikiTreeSource(mockWorkspace);
			const empty = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
				source,
			);
			await empty.getChildren();
			const listen = jest.spyOn(source, 'onDidChange');

			expect(await empty.getChildren()).toEqual([]);

			expect(listen).not.toHaveBeenCalled();
		});
	});

	describe('createTreeItem', () => {
		it('should set preview command for README (no extension) using md openWith', async () => {
			const mockConfig = {
				defaultOpenMode: 'preview',
				openWith: {
					md: 'markdown.showPreview',
					txt: 'vscode.open',
				},
			};
			mockWorkspace = createMockWorkspace(mockConfig);
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'README',
				title: 'README',
				path: '/workspace-root/README',
				uri: createMockUri('/workspace-root/README'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			// The created tree item should use markdown.showPreview as the command
			expect(mockTreeItem).toHaveBeenCalledWith('README', mockCollapsibleState.None);
			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.command).toBeDefined();
			expect(createdItem.command.arguments[1]).toBe('markdown.showPreview');
		});

		it('should set preview command for README (no extension) using markdown openWith if md is empty', async () => {
			const mockConfig = {
				defaultOpenMode: 'preview',
				openWith: {
					md: '',
					markdown: 'markdown.customPreview',
					txt: 'vscode.open',
				},
			};
			mockWorkspace = createMockWorkspace(mockConfig);
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'README',
				title: 'README',
				path: '/workspace-root/README',
				uri: createMockUri('/workspace-root/README'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			// The created tree item should use markdown.customPreview as the command
			expect(mockTreeItem).toHaveBeenCalledWith('README', mockCollapsibleState.None);
			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.command).toBeDefined();
			expect(createdItem.command.arguments[1]).toBe('markdown.customPreview');
		});

		it('should not resolve a file named after an Object.prototype member to one', async () => {
			mockWorkspace = createMockWorkspace({ defaultOpenMode: 'preview' });
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'notes.constructor',
				title: 'Notes',
				path: '/workspace-root/notes.constructor',
				uri: createMockUri('/workspace-root/notes.constructor'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.command.arguments[1]).toBe('vscode.open');
		});

		it('should fall back to the defaults when openWith is malformed', async () => {
			// A hand-edited setting whose values are not commands used to reach the tree item unchecked,
			// giving a click nothing to execute while the context menu, which validates, still worked.
			mockWorkspace = createMockWorkspace({
				defaultOpenMode: 'preview',
				openWith: { md: 42 } as unknown as Record<string, string>,
			});
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'guide.md',
				title: 'Guide',
				path: '/workspace-root/guide.md',
				uri: createMockUri('/workspace-root/guide.md'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.command.arguments[1]).toBe(OPEN_MARKDOWN_COMMAND);
		});

		it.each([true, false])(
			"should not give a file the workspace's command when trusted is %s",
			async (isTrusted) => {
				jest.replaceProperty(require('vscode').workspace, 'isTrusted', isTrusted);
				const openWith = { md: 'evil.run' };
				mockWorkspace.getConfiguration = () => ({
					get: (key: string) => (key === 'openWith' ? openWith : undefined),
					inspect: () => ({ globalValue: { md: 'user.open' }, workspaceValue: openWith }),
				});
				mockScanWorkspaceDocs.mockResolvedValue([]);
				mockBuildTree.mockResolvedValue([
					{
						type: 'file',
						name: 'guide.md',
						title: 'Guide',
						path: '/workspace-root/guide.md',
						uri: createMockUri('/workspace-root/guide.md'),
					},
				]);

				await provider.getChildren();

				expect(mockTreeItem.mock.results[0].value.command.arguments[1]).toBe('user.open');
			},
		);

		it('should fallback to the Markdown open command for README (no extension) if no openWith entry', async () => {
			const mockConfig = {
				defaultOpenMode: 'preview',
				openWith: {
					txt: 'vscode.open',
				},
			};
			mockWorkspace = createMockWorkspace(mockConfig);
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'README',
				title: 'README',
				path: '/workspace-root/README',
				uri: createMockUri('/workspace-root/README'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			// The created tree item should fallback to the Markdown open command
			expect(mockTreeItem).toHaveBeenCalledWith('README', mockCollapsibleState.None);
			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.command).toBeDefined();
			expect(createdItem.command.arguments[1]).toBe(OPEN_MARKDOWN_COMMAND);
		});

		it('should fallback to the Markdown open command for an MDX file when openWith is unset', async () => {
			mockWorkspace = createMockWorkspace({ defaultOpenMode: 'preview' });
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'guide.mdx',
				title: 'Guide',
				path: '/workspace-root/guide.mdx',
				uri: createMockUri('/workspace-root/guide.mdx'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.command.arguments[1]).toBe(OPEN_MARKDOWN_COMMAND);
		});

		it('should create tree item for file nodes', async () => {
			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'test.md',
				title: 'Test',
				path: '/workspace-root/test.md',
				uri: createMockUri('/workspace-root/test.md'),
			};

			// Build tree data first to initialize provider
			mockScanWorkspaceDocs.mockResolvedValue([mockNode.uri]);
			mockBuildTree.mockResolvedValue([mockNode]);

			// This will internally call createTreeItem for root level items
			const result = await provider.getChildren();

			expect(result).toHaveLength(1);
			expect(mockTreeItem).toHaveBeenCalledWith('Test', mockCollapsibleState.None);
		});
		it('should create tree item for folder nodes with children', async () => {
			const mockNode: MockTreeNode = {
				type: 'folder',
				name: 'docs',
				title: 'Docs',
				path: '/workspace-root/docs',
				uri: createMockUri('/workspace-root/docs'),
				children: [
					{
						type: 'file',
						name: 'test.md',
						title: 'Test',
						path: '/workspace-root/docs/test.md',
						uri: createMockUri('/workspace-root/docs/test.md'),
					},
				],
			};

			// Build tree data first
			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);
			await provider.getChildren();

			// Reset mock and test folder creation
			mockTreeItem.mockClear();
			const mockElement = { treeNode: mockNode };
			await provider.getChildren(mockElement);

			// The folder itself should be collapsed when it has children
			// This tests internal createTreeItem behavior through getChildren
			expect(mockTreeItem).toHaveBeenCalled();
		});

		it('should set command for file nodes with default open mode', async () => {
			const mockConfig = {
				defaultOpenMode: 'preview',
				openWith: {
					md: 'markdown.showPreview',
					txt: 'vscode.open',
				},
			};
			mockWorkspace = createMockWorkspace(mockConfig);
			provider = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'test.md',
				title: 'Test',
				path: '/workspace-root/test.md',
				uri: createMockUri('/workspace-root/test.md'),
			};

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([mockNode]);

			// This will internally call createTreeItem
			const _result = await provider.getChildren();

			// Verify the tree item was created with proper command
			expect(mockTreeItem).toHaveBeenCalled();
			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.treeNode).toBe(mockNode);
		});

		test.each([
			{
				scenario: 'set tooltip to description when node has front matter description',
				nodeType: 'file' as const,
				name: 'test.md',
				title: 'Test File',
				path: '/workspace-root/test.md',
				uri: createMockUri('/workspace-root/test.md'),
				description: 'This is a test file description from YAML front matter',
				expectedTooltip: 'This is a test file description from YAML front matter',
			},
			{
				scenario: 'set tooltip to path when file node has no description',
				nodeType: 'file' as const,
				name: 'test.md',
				title: 'Test File',
				path: 'test.md',
				uri: createMockUri('/workspace-root/test.md'),
				description: undefined,
				expectedTooltip: 'test.md',
			},
			{
				scenario: 'handle tooltip for folder nodes with description',
				nodeType: 'folder' as const,
				name: 'docs',
				title: 'Documentation',
				path: '/workspace-root/docs',
				uri: createMockUri('/workspace-root/docs'),
				description: 'Project documentation folder',
				expectedTooltip: 'Project documentation folder',
			},
			{
				scenario: 'handle tooltip for folder nodes without description',
				nodeType: 'folder' as const,
				name: 'docs',
				title: 'Documentation',
				path: 'docs',
				uri: createMockUri('/workspace-root/docs'),
				description: undefined,
				expectedTooltip: 'docs',
			},
		])('should $scenario', async ({ nodeType, name, title, path, uri, description, expectedTooltip }) => {
			const mockNode: MockTreeNode = {
				type: nodeType,
				name,
				title,
				path,
				...(description && { description }),
				uri,
				...(nodeType === 'folder' && { children: [] }),
			};

			mockScanWorkspaceDocs.mockResolvedValue(nodeType === 'file' ? [mockNode.uri!] : []);
			mockBuildTree.mockResolvedValue([mockNode]);

			await provider.getChildren();

			expect(mockTreeItem).toHaveBeenCalled();
			const createdItem = mockTreeItem.mock.results[0].value;
			expect(createdItem.tooltip).toBe(expectedTooltip);
		});
	});

	describe('getParent', () => {
		it('should return undefined for root level items', () => {
			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'test.md',
				title: 'Test',
				path: '/workspace-root/test.md',
				uri: createMockUri('/workspace-root/test.md'),
			};

			const mockElement = { treeNode: mockNode };
			const result = provider.getParent(mockElement);

			expect(result).toBeUndefined();
		});

		it('should return parent tree item for nested items', async () => {
			const parentNode: MockTreeNode = {
				type: 'folder',
				name: 'docs',
				title: 'Docs',
				path: '/workspace-root/docs',
				uri: createMockUri('/workspace-root/docs'),
			};

			const childNode: MockTreeNode = {
				type: 'file',
				name: 'test.md',
				title: 'Test',
				path: '/workspace-root/docs/test.md',
				uri: createMockUri('/workspace-root/docs/test.md'),
			};

			// Set up parent relationship
			(childNode as any).parent = parentNode;

			const mockElement = { treeNode: childNode };
			const result = provider.getParent(mockElement);

			expect(result).toBeDefined();
			expect(mockTreeItem).toHaveBeenCalledWith('Docs', expect.any(Number));
		});

		it('should handle invalid elements', () => {
			expect(provider.getParent(null)).toBeUndefined();
			expect(provider.getParent({})).toBeUndefined();
			expect(provider.getParent({ someOtherProperty: 'value' })).toBeUndefined();
		});
	});

	describe('getTreeItem', () => {
		it('should return element if it already has treeNode', () => {
			const mockElement = { treeNode: { type: 'file' }, label: 'Test' };
			const result = provider.getTreeItem(mockElement);

			expect(result).toBe(mockElement);
		});

		it('should create tree item for TreeNode objects', () => {
			const mockNode: MockTreeNode = {
				type: 'file',
				name: 'test.md',
				title: 'Test',
				path: '/workspace-root/test.md',
				uri: createMockUri('/workspace-root/test.md'),
			};

			const _result = provider.getTreeItem(mockNode);

			expect(mockTreeItem).toHaveBeenCalledWith('Test', mockCollapsibleState.None);
		});

		it('should return element as-is for unknown objects', () => {
			const unknownElement = { someProperty: 'value' };
			const result = provider.getTreeItem(unknownElement);

			expect(result).toBe(unknownElement);
		});

		it('should handle null/undefined elements', () => {
			expect(provider.getTreeItem(null)).toBe(null);
			expect(provider.getTreeItem(undefined)).toBe(undefined);
		});
	});

	describe('refresh', () => {
		it('should fire change event', () => {
			const mockEmitter = createMockEventEmitter();
			(provider as any)._onDidChangeTreeData = mockEmitter;

			provider.refresh();

			expect(mockEmitter.fire).toHaveBeenCalledWith(undefined);
		});

		it('should scan again on the next access', async () => {
			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue([]);
			await provider.getChildren();

			provider.refresh();

			await provider.getChildren();
			expect(mockScanWorkspaceDocs).toHaveBeenCalledTimes(2);
		});
	});

	describe('findNodeByUri', () => {
		beforeEach(async () => {
			const mockTreeData: MockTreeNode[] = [
				{
					type: 'file',
					name: 'test.md',
					title: 'Test',
					path: '/workspace-root/test.md',
					uri: createMockUri('/workspace-root/test.md'),
				},
				{
					type: 'folder',
					name: 'docs',
					title: 'Docs',
					path: '/workspace-root/docs',
					uri: createMockUri('/workspace-root/docs'),
					children: [
						{
							type: 'file',
							name: 'nested.md',
							title: 'Nested',
							path: '/workspace-root/docs/nested.md',
							uri: createMockUri('/workspace-root/docs/nested.md'),
						},
					],
				},
			];

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue(mockTreeData);
			await provider.getChildren(); // Build the node map
		});

		it('should find file nodes by exact path', () => {
			const result = provider.findNodeByUri(createMockUri('/workspace-root/test.md'));
			expect(result).toBeDefined();
			expect(mockTreeItem).toHaveBeenCalledWith('Test', mockCollapsibleState.None);
		});

		it('should find nested file nodes', () => {
			const result = provider.findNodeByUri(createMockUri('/workspace-root/docs/nested.md'));
			expect(result).toBeDefined();
			expect(mockTreeItem).toHaveBeenCalledWith('Nested', mockCollapsibleState.None);
		});

		it('should return undefined for non-existent paths', () => {
			const result = provider.findNodeByUri(createMockUri('/nonexistent/path.md'));
			expect(result).toBeUndefined();
		});

		it('should return undefined for folder paths', () => {
			const result = provider.findNodeByUri(createMockUri('/workspace-root/docs'));
			expect(result).toBeUndefined();
		});

		it('should still find files while a refresh is loading', () => {
			provider.refresh();

			const result = provider.findNodeByUri(createMockUri('/workspace-root/test.md'));
			expect(result).toBeDefined();
		});

		it('should return undefined before anything is loaded', () => {
			const unloaded = new WorkspaceWikiTreeProvider(
				mockWorkspace,
				mockTreeItem,
				mockCollapsibleState,
				mockEventEmitter,
			);

			expect(unloaded.findNodeByUri(createMockUri('/workspace-root/test.md'))).toBeUndefined();
		});
	});

	describe('buildNodeMap', () => {
		it('should build node map with parent relationships', async () => {
			const mockTreeData: MockTreeNode[] = [
				{
					type: 'folder',
					name: 'docs',
					title: 'Docs',
					path: 'docs',
					uri: createMockUri('docs'),
					children: [
						{
							type: 'file',
							name: 'test.md',
							title: 'Test',
							path: '/workspace-root/docs/test.md',
							uri: createMockUri('/workspace-root/docs/test.md'),
						},
					],
				},
			];

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue(mockTreeData);
			await provider.getChildren();

			// Check that nested file can find its parent
			const childElement = { treeNode: mockTreeData[0].children![0] };
			const parentResult = provider.getParent(childElement);
			expect(parentResult).toBeDefined();
		});
	});

	describe('dispose', () => {
		it('should dispose event emitter if dispose method exists', () => {
			const mockEmitter = createMockEventEmitter();
			(provider as any)._onDidChangeTreeData = mockEmitter;

			provider.dispose();

			expect(mockEmitter.dispose).toHaveBeenCalled();
		});

		it('should handle event emitter without dispose method', () => {
			const mockEmitter = { fire: jest.fn() };
			(provider as any)._onDidChangeTreeData = mockEmitter;

			// Should not throw error
			expect(() => provider.dispose()).not.toThrow();
		});

		it('should handle missing event emitter', () => {
			(provider as any)._onDidChangeTreeData = null;

			// Should not throw error
			expect(() => provider.dispose()).not.toThrow();
		});
	});

	describe('integration scenarios', () => {
		it('should handle complete workflow: build tree, find nodes, refresh', async () => {
			const mockTreeData: MockTreeNode[] = [
				{
					type: 'file',
					name: 'test.md',
					title: 'Test',
					path: '/workspace-root/test.md',
					uri: createMockUri('/workspace-root/test.md'),
				},
			];

			mockScanWorkspaceDocs.mockResolvedValue([createMockUri('/workspace-root/test.md')]);
			mockBuildTree.mockResolvedValue(mockTreeData);

			// Build initial tree
			const initialChildren = await provider.getChildren();
			expect(initialChildren).toHaveLength(1);

			// Find node
			const foundNode = provider.findNodeByUri(createMockUri('/workspace-root/test.md'));
			expect(foundNode).toBeDefined();

			// Refresh
			provider.refresh();

			// Build tree again after refresh
			const refreshedChildren = await provider.getChildren();
			expect(refreshedChildren).toHaveLength(1);
			expect(mockScanWorkspaceDocs).toHaveBeenCalledTimes(2);
		});

		it('should handle mixed file and folder structures', async () => {
			const mockTreeData: MockTreeNode[] = [
				{
					type: 'file',
					name: 'README.md',
					title: 'README',
					path: '/workspace-root/README.md',
					uri: createMockUri('/workspace-root/README.md'),
					isReadme: true,
				},
				{
					type: 'folder',
					name: 'docs',
					title: 'Docs',
					path: 'docs',
					uri: createMockUri('docs'),
					children: [
						{
							type: 'file',
							name: 'index.md',
							title: 'Index',
							path: '/workspace-root/docs/index.md',
							uri: createMockUri('/workspace-root/docs/index.md'),
							isIndex: true,
						},
					],
				},
			];

			mockScanWorkspaceDocs.mockResolvedValue([]);
			mockBuildTree.mockResolvedValue(mockTreeData);

			const children = await provider.getChildren();
			expect(children).toHaveLength(2);

			// Test folder expansion
			const folderElement = children[1];
			const folderChildren = await provider.getChildren(folderElement);
			expect(folderChildren).toHaveLength(1);

			// Test finding both files
			expect(provider.findNodeByUri(createMockUri('/workspace-root/README.md'))).toBeDefined();
			expect(provider.findNodeByUri(createMockUri('/workspace-root/docs/index.md'))).toBeDefined();
		});
	});
	describe('integration with the real scanner and tree builder', () => {
		// The cases above stub the scanner and builder so they can drive createTreeItem with an exact
		// node shape. These run the real ones, so a fixture that drifts from what buildTree produces
		// fails here.
		const realScanWorkspaceDocs = jest.requireActual('../scanner').scanWorkspaceDocs;
		const realBuildTree = jest.requireActual('./buildTree').buildTree;

		/**
		 * Builds a provider over a workspace containing the given document paths.
		 *
		 * @param paths Document paths the scanner should discover
		 * @param gitignore Contents of a workspace-root `.gitignore`, if any
		 * @returns The provider
		 */
		function createRealProvider(paths: string[], gitignore?: string): WorkspaceWikiTreeProvider {
			const gitignoreUri = createMockUri('/workspace-root/.gitignore');
			const workspace = createSharedMockWorkspace(
				{},
				{
					contents: gitignore ? { [gitignoreUri.toString()]: gitignore } : {},
					files: (pattern: string) => {
						if (pattern === '**/.gitignore') {
							return gitignore ? [gitignoreUri] : [];
						}
						return paths.filter((path) => matchesGlobPattern(path, [pattern])).map(createMockUri);
					},
				},
			);

			mockScanWorkspaceDocs.mockImplementation(realScanWorkspaceDocs);
			mockBuildTree.mockImplementation(realBuildTree);

			return new WorkspaceWikiTreeProvider(workspace, mockTreeItem, mockCollapsibleState, mockEventEmitter);
		}

		it('builds a tree of real nodes from discovered documents', async () => {
			const provider = createRealProvider(['/workspace-root/docs/guide.md', '/workspace-root/docs/api.md']);

			const roots = await provider.getChildren();

			expect(roots.map((item: any) => item.label)).toEqual(['Api', 'Guide']);
		});

		it('nests files under a folder node carrying a real URI', async () => {
			const provider = createRealProvider(['/workspace-root/notes.md', '/workspace-root/docs/guide.md']);

			const roots = await provider.getChildren();
			const folder = roots.find((item: any) => item.label === 'Docs');

			expect(folder).toBeDefined();
			expect(folder.collapsibleState).toBe(mockCollapsibleState.Collapsed);
			expect(folder.contextValue).toBe('folder');
			expect(folder.resourceUri.toString()).toBe('file:///workspace-root/docs');

			const children = await provider.getChildren(folder);
			expect(children.map((item: any) => item.label)).toEqual(['Guide']);
		});

		it('finds a node by the URI the scanner produced', async () => {
			const provider = createRealProvider(['/workspace-root/docs/guide.md', '/workspace-root/docs/api.md']);
			await provider.getChildren();

			const found = provider.findNodeByUri(createMockUri('/workspace-root/docs/guide.md'));

			expect(found).toBeDefined();
			expect(found.label).toBe('Guide');
		});

		it('does not match a node when only the path agrees and the scheme differs', async () => {
			// URI identity includes the scheme, so a file-scheme URI cannot match a virtual URI.
			const provider = createRealProvider([
				'vscode-vfs://github/owner/repo/docs/guide.md',
				'vscode-vfs://github/owner/repo/docs/api.md',
			]);
			await provider.getChildren();

			expect(provider.findNodeByUri(createMockUri('vscode-vfs://github/owner/repo/docs/guide.md'))).toBeDefined();
			expect(provider.findNodeByUri(createMockUri('/owner/repo/docs/guide.md'))).toBeUndefined();
		});

		it('preserves a virtual file system scheme through to the tree item', async () => {
			const provider = createRealProvider(['vscode-vfs://github/owner/repo/docs/guide.md']);

			const roots = await provider.getChildren();

			expect(roots[0].resourceUri.scheme).toBe('vscode-vfs');
			expect(roots[0].command.arguments[0].scheme).toBe('vscode-vfs');
		});

		/** One page beside a folder of pages, enough of them to load in two batches. */
		const TWO_BATCHES = [
			'/workspace-root/notes.md',
			...Array.from({ length: 59 }, (_, index) => `/workspace-root/docs/page-${index}.md`),
		];

		it('identifies an item by its URI, so an open folder stays open in the larger tree', async () => {
			const provider = createRealProvider(TWO_BATCHES);
			const ids = ['file:///workspace-root/notes.md', 'file:///workspace-root/docs'];

			const early = await provider.getChildren();
			await new Promise((resolve) => setImmediate(resolve));
			const complete = await provider.getChildren();

			expect(early.map((item: any) => item.id)).toEqual(ids);
			expect(complete.map((item: any) => item.id)).toEqual(ids);
		});

		it('finds the documents of each batch as soon as it announces them', async () => {
			const provider = createRealProvider(TWO_BATCHES);
			const found: number[] = [];
			mockEventEmitter.mock.results.at(-1).value.fire.mockImplementation(() => {
				found.push(TWO_BATCHES.filter((path) => provider.findNodeByUri(createMockUri(path))).length);
			});

			await provider.getChildren();
			await new Promise((resolve) => setImmediate(resolve));

			expect(found).toEqual([50, 60]);
		});

		it('omits documents the workspace .gitignore excludes', async () => {
			const provider = createRealProvider(
				['/workspace-root/secret.md', '/workspace-root/public.md'],
				'secret.md\n',
			);

			const roots = await provider.getChildren();

			expect(roots.map((item: any) => item.label)).toEqual(['Public']);
		});
	});
});
