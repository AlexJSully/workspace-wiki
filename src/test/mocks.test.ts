import {
	createFileDiscoveryMockWorkspace,
	createHiddenFilesMockWorkspace,
	createMockBridge,
	createMockMarkdownExtension,
	createMockPage,
	createMockUri,
	createMockWorkspace,
	holdSearches,
	setMockExtensions,
} from './mocks';

const ROOT = createMockUri('/workspace-root');
const paths = (uris: { path: string }[]) => uris.map(({ path }) => path);

describe('createMockUri', () => {
	test.each([
		{ input: '/docs/a b.md', scheme: 'file', path: '/docs/a b.md' },
		{ input: 'vscode-vfs://github/owner/repo/a.md', scheme: 'vscode-vfs', path: '/owner/repo/a.md' },
		{ input: 'untitled:a.md', scheme: 'untitled', path: 'a.md' },
	])('reads $input as a $scheme address', ({ input, scheme, path }) => {
		expect(createMockUri(input)).toMatchObject({ scheme, path });
	});

	it('takes a drive letter for a file, not for a scheme', () => {
		expect(createMockUri('C:/docs').scheme).toBe('file');
	});
});

describe('createMockWorkspace', () => {
	it('reports the settings given, and leaves the rest undefined for the code under test to default', () => {
		const settings = createMockWorkspace({ maxSearchDepth: 0 }).getConfiguration!('workspaceWiki');

		expect(settings.get('maxSearchDepth')).toBe(0);
		expect(settings.get('excludeGlobs')).toBeUndefined();
	});

	it('finds the files given, or asks a function by pattern', async () => {
		const file = createMockUri('/workspace-root/a.md');
		const byPattern = createMockWorkspace({}, { files: (pattern) => (pattern === '**/*.md' ? [file] : []) });

		expect(await createMockWorkspace({}, { files: [file] }).findFiles('**/*')).toEqual([file]);
		expect(await byPattern.findFiles({ pattern: '**/*.md' } as any)).toEqual([file]);
		expect(await byPattern.findFiles('**/*.txt')).toEqual([]);
	});

	it('reads the contents given, and fails as VS Code does for any other file', async () => {
		const { fs } = createMockWorkspace({}, { contents: { [`${ROOT}/a.md`]: 'é' } });

		expect(new TextDecoder().decode(await fs.readFile(createMockUri('/workspace-root/a.md')))).toBe('é');
		await expect(fs.readFile(createMockUri('/workspace-root/b.md'))).rejects.toMatchObject({
			code: 'FileNotFound',
		});
	});

	it('lists the files directly in a folder', async () => {
		const { fs } = createMockWorkspace({}, { contents: { [`${ROOT}/a.md`]: '', [`${ROOT}/docs/b.md`]: '' } });

		expect(await fs.readDirectory!(ROOT)).toEqual([['a.md', 1]]);
	});

	test.each([
		{ path: '/workspace-root/docs/a.md', expected: 'a.md' },
		{ path: '/workspace-root/b.md', expected: 'b.md' },
		{ path: '/workspace-root', expected: '' },
		{ path: '/workspace-root-2/c.md', expected: '/workspace-root-2/c.md' },
	])('makes $path relative to its innermost folder: "$expected"', ({ path, expected }) => {
		const workspace = createMockWorkspace({}, { folders: [ROOT, createMockUri('/workspace-root/docs')] });

		expect(workspace.asRelativePath!(createMockUri(path))).toBe(expected);
	});
});

describe('holdSearches', () => {
	it('keeps a search waiting until it is released', async () => {
		const workspace = createMockWorkspace({}, { files: [ROOT] });
		const release = holdSearches(workspace);
		const found = jest.fn();
		const search = workspace.findFiles('**/*').then(found);

		await new Promise((resolve) => setImmediate(resolve));
		expect(found).not.toHaveBeenCalled();
		release();
		await search;

		expect(found).toHaveBeenCalledWith([ROOT]);
	});
});

describe('the ready-made workspaces', () => {
	it('hold hidden and visible files, with the setting under test', async () => {
		const workspace = createHiddenFilesMockWorkspace(true);

		expect(workspace.getConfiguration!('workspaceWiki').get('showHiddenFiles')).toBe(true);
		expect(paths(await workspace.findFiles('**/*'))).toEqual(
			expect.arrayContaining(['/workspace-root/.env', '/workspace-root/visible.txt']),
		);
	});

	it('pass on the extensions and exclusions of a discovery test', () => {
		const settings = createFileDiscoveryMockWorkspace(['go'], ['**/a/**']).getConfiguration!('workspaceWiki');

		expect(settings.get('supportedExtensions')).toEqual(['go']);
		expect(settings.get('excludeGlobs')).toEqual(['**/a/**']);
	});
});

describe('createMockMarkdownExtension', () => {
	const editors = (extension: { packageJSON: any }) =>
		extension.packageJSON.contributes.customEditors.map(({ viewType, selector }: any) => [
			viewType,
			selector.map(({ filenamePattern }: any) => filenamePattern),
		]);

	it('offers the preview, and the editor for the patterns given', () => {
		expect(editors(createMockMarkdownExtension({ selectorPatterns: ['*.mdx'] }))).toEqual([
			['vscode.markdown.preview.editor', ['*.md']],
			['vscode.markdown.editor', ['*.mdx']],
		]);
	});

	it('leaves the editor out, as an older VS Code does', () => {
		expect(editors(createMockMarkdownExtension({ markdownEditor: false }))).toEqual([
			['vscode.markdown.preview.editor', ['*.md']],
		]);
	});
});

describe('setMockExtensions', () => {
	it('replaces what VS Code reports as installed', () => {
		const extension = createMockMarkdownExtension();

		setMockExtensions([extension]);
		expect(require('vscode').extensions.all).toEqual([extension]);

		setMockExtensions([]);
		expect(require('vscode').extensions.all).toEqual([]);
	});
});

describe('createMockPage', () => {
	it('is a Markdown page unless told otherwise', () => {
		expect(createMockPage()).toMatchObject({ kind: 'markdown', path: 'docs/guide.md' });
		expect(createMockPage({ kind: 'image', title: 'Flow' })).toMatchObject({ kind: 'image', title: 'Flow' });
	});
});

describe('createMockBridge', () => {
	it('records what the webview posts, and keeps the state it saves', () => {
		const bridge = createMockBridge({ saved: 1 });
		expect(bridge.getState()).toEqual({ saved: 1 });

		bridge.post({ type: 'ready' });
		bridge.setState({ saved: 2 });

		expect(bridge.posted).toEqual([{ type: 'ready' }]);
		expect(bridge.getState()).toEqual({ saved: 2 });
	});

	it('delivers host messages until the webview stops listening', () => {
		const bridge = createMockBridge();
		const listener = jest.fn();
		const stop = bridge.subscribe(listener);

		bridge.deliver({ type: 'searchPending', query: 'a' });
		stop();
		bridge.deliver({ type: 'searchPending', query: 'b' });

		expect(listener.mock.calls).toEqual([[{ type: 'searchPending', query: 'a' }]]);
	});
});
