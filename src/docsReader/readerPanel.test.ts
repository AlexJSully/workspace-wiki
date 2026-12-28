import { createMockUri, createMockWorkspace, holdSearches } from '../test/mocks';
import {
	EXTENSION,
	FOLDER_ROOT,
	GUIDE,
	README,
	REPOSITORY_ROOT,
	createExternalManager,
	createReaderManager,
	panelAt,
	sent,
	settle,
} from '../test/reader';
import { WikiTreeSource } from '../tree/wikiTreeSource';
import { DocsReaderManager } from './readerPanel';

const vscode = require('vscode');

beforeEach(() => {
	vscode.commands.getCommands.mockResolvedValue([]);
});

/** Pages enough for the tree to load in two batches, the first of them of 50. */
const PAGES = Array.from({ length: 60 }, (_, index) => `page-${index}.md`);

/**
 * Lets the first batch of a load be read and holds the rest, so a test can look at a partial tree.
 *
 * @returns Releases the held reads
 */
function holdSecondBatch(): () => void {
	const { fs } = vscode.workspace;
	let release = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let reads = 0;
	const readFile = async (uri: unknown) => {
		reads++;
		if (reads > 50) {
			await held;
		}
		return fs.readFile(uri);
	};
	jest.replaceProperty(vscode.workspace, 'fs', { ...fs, readFile });
	return release;
}

describe('DocsReaderManager.open', () => {
	it('opens a scripted webview limited to the bundle, the media folder, and the workspace', () => {
		const { manager } = createReaderManager();

		manager.open();

		const [viewType, title, column, options] = vscode.window.createWebviewPanel.mock.calls[0];
		expect(viewType).toBe('workspaceWiki.docsReader');
		expect(title).toBe('workspace-root');
		expect(column).toBe(vscode.ViewColumn.Active);
		expect(options.enableScripts).toBe(true);
		expect(options.localResourceRoots.map((uri: any) => uri.path)).toEqual([
			'/extension/dist/webview',
			'/extension/media',
			'/workspace-root',
		]);
	});

	it('reveals the open tab rather than opening another, unless asked for a new tab', () => {
		const { manager } = createReaderManager();

		const first = manager.open();
		const again = manager.open();
		const second = manager.open(undefined, { newTab: true });

		expect(again).toBe(first);
		expect(second).not.toBe(first);
		expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(2);
		expect(first.panel.reveal).toHaveBeenCalled();
	});

	it('forgets a tab once it is closed', () => {
		const { manager } = createReaderManager();
		manager.open();

		panelAt().dispose();
		manager.open();

		expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(2);
		expect(manager.openTabs).toHaveLength(1);
	});

	it('closes every tab when disposed', () => {
		const { manager } = createReaderManager();
		manager.open();
		manager.open(undefined, { newTab: true });

		manager.dispose();

		expect(panelAt(0).dispose).toHaveBeenCalled();
		expect(panelAt(1).dispose).toHaveBeenCalled();
		expect(manager.openTabs).toHaveLength(0);
	});
});

describe('DocsReaderManager tree', () => {
	it('keeps the tree once the last tab closes, so the next tab opens without a scan', async () => {
		const { manager, workspace } = createReaderManager();
		const findFiles = jest.spyOn(workspace, 'findFiles');
		manager.open();
		manager.open(undefined, { newTab: true });
		await manager.getTree();
		const scans = findFiles.mock.calls.length;

		panelAt(0).dispose();
		panelAt(1).dispose();
		manager.open();
		panelAt(2).receive({ type: 'ready' });
		await settle();

		expect(findFiles.mock.calls.length).toBe(scans);
		expect(sent(panelAt(2), 'init')[0]).toMatchObject({ complete: true, tree: [{ uri: README }, {}] });
		panelAt(2).receive({ type: 'search', query: 'scanner' });
		await settle();
		expect(sent(panelAt(2), 'searchResults')[0].results.map(({ uri }) => uri)).toEqual([GUIDE]);
	});

	it('keeps searching in a tab after another one closes', async () => {
		const { manager } = createReaderManager();
		manager.open();
		manager.open(undefined, { newTab: true });
		await settle();

		panelAt(1).dispose();
		panelAt(0).receive({ type: 'search', query: 'scanner' });
		await settle();

		expect(sent(panelAt(0), 'searchResults')[0].results.map(({ uri }) => uri)).toEqual([GUIDE]);
	});

	it('shares its scan with whatever else uses the source', async () => {
		const { workspace } = createReaderManager();
		const findFiles = jest.spyOn(workspace, 'findFiles');
		const source = new WikiTreeSource(workspace);
		const manager = new DocsReaderManager(EXTENSION, workspace, source);

		const [first, second] = await Promise.all([source.load(), manager.getTree()]);

		expect(second).toBe(first);
		expect(findFiles.mock.calls.filter(([pattern]) => String(pattern).includes('*.md'))).toHaveLength(1);
	});

	it('keeps the pages of the newest load when an older load finishes after it', async () => {
		const NEW_PAGE = 'file:///workspace-root/docs/new.md';
		const { manager, workspace, contents } = createReaderManager({}, ['README.md', 'docs/guide.md', 'docs/new.md']);
		contents[NEW_PAGE] = '# New';
		const findFiles = workspace.findFiles;
		// The older load waits on `gate` and sees the listing from before `new.md` was added.
		let stale = true;
		let releaseOlder: () => void = () => undefined;
		let gate = new Promise<void>((resolve) => {
			releaseOlder = resolve;
		});
		jest.spyOn(workspace, 'findFiles').mockImplementation(async (pattern, exclude, maxResults) => {
			await gate;
			const found = await findFiles(pattern, exclude, maxResults);
			return stale ? found.filter((uri) => !uri.path.endsWith('/new.md')) : found;
		});

		const older = manager.getTree();
		manager.refresh();
		stale = false;
		gate = Promise.resolve();
		await manager.getTree();
		stale = true;
		releaseOlder();
		await older;

		expect((await manager.findDoc(NEW_PAGE))?.title).toBe('New');
	});
});

describe('DocsReaderManager while the tree loads', () => {
	const PRIVATE = 'file:///workspace-root/src/notes.md';

	it('opens on the README at the top of the workspace', async () => {
		const { workspace } = createReaderManager();
		holdSearches(workspace);
		const log = jest.fn();
		const manager = new DocsReaderManager(EXTENSION, workspace, undefined, log);
		manager.open();

		panelAt().receive({ type: 'ready' });
		await settle();
		expect(sent(panelAt(), 'init')).toEqual([
			expect.objectContaining({ tree: [], complete: false, home: README, route: undefined }),
		]);
		panelAt().receive({ type: 'navigate', uri: README });
		await settle();

		expect(sent(panelAt(), 'page')[0].page).toMatchObject({ uri: README, path: 'README.md' });
		expect(log.mock.calls).toEqual([[expect.stringMatching(/^Sent the first page after \d+ ms\.$/)]]);
	});

	test.each([
		{ description: 'excludeGlobs excludes the README', config: { excludeGlobs: ['**/README.md'] }, folders: 1 },
		{ description: 'excludeGlobs names the README alone', config: { excludeGlobs: ['README.md'] }, folders: 1 },
		{ description: 'Markdown is not a supported type', config: { supportedExtensions: ['txt'] }, folders: 1 },
		{ description: 'the workspace has several folders', config: {}, folders: 2 },
		{ description: 'there are several READMEs', config: {}, folders: 1, other: 'readme.txt' },
	])('waits for the tree to settle the home page when $description', async ({ config, folders, other }) => {
		const { manager, workspace, contents } = createReaderManager(config);
		if (other) {
			contents[`file:///workspace-root/${other}`] = 'Other';
		}
		workspace.workspaceFolders = ['/workspace-root', '/other'].slice(0, folders).map((path) => ({
			uri: createMockUri(path),
		}));
		holdSearches(workspace);
		manager.open();

		panelAt().receive({ type: 'ready' });
		await settle();

		expect(sent(panelAt(), 'init')[0].home).toBeUndefined();
	});

	test.each([
		{ description: 'in lower case', name: 'readme.md', config: {} },
		{ description: 'without an extension', name: 'README', config: {} },
		{ description: 'only includeGlobs names', name: 'README.adoc', config: { includeGlobs: ['README.adoc'] } },
	])('finds a README $description', async ({ name, config }) => {
		const { manager, workspace, contents } = createReaderManager(config);
		delete contents[README];
		contents[`file:///workspace-root/${name}`] = '# Home';
		holdSearches(workspace);
		manager.open();

		panelAt().receive({ type: 'ready' });
		await settle();

		expect(sent(panelAt(), 'init')[0].home).toBe(`file:///workspace-root/${name}`);
	});

	it('does not take a folder, or a link to one, for the README', async () => {
		const { File, Directory, SymbolicLink } = vscode.FileType;
		const { manager, workspace } = createReaderManager();
		jest.spyOn(workspace.fs, 'readDirectory').mockResolvedValue([
			['README.txt', Directory],
			['README', Directory | SymbolicLink],
			['README.md', File],
		]);
		holdSearches(workspace);
		manager.open();

		panelAt().receive({ type: 'ready' });
		await settle();

		expect(sent(panelAt(), 'init')[0].home).toBe(README);
	});

	it('opens on a file named while the README was being looked for', async () => {
		const { manager, workspace } = createReaderManager();
		holdSearches(workspace);
		manager.open();

		panelAt().receive({ type: 'ready' });
		panelAt().visible = false;
		manager.open(createMockUri('/workspace-root/docs/guide.md'));
		await settle();

		expect(sent(panelAt(), 'init')[0].route).toEqual({ kind: 'page', uri: GUIDE });
	});

	test.each([
		{
			description: 'the scan fails',
			method: 'findFiles',
			message: 'Workspace Wiki could not load the wiki: search service stopped',
		},
		{
			description: 'the workspace folder cannot be listed',
			method: 'readDirectory',
			message: 'Workspace Wiki could not list the workspace folder: search service stopped',
		},
	])('tells the user when $description', async ({ method, message }) => {
		const { manager, workspace } = createReaderManager();
		const owner: any = method === 'findFiles' ? workspace : workspace.fs;
		jest.spyOn(owner, method).mockRejectedValue(new Error('search service stopped'));
		manager.open();

		panelAt().receive({ type: 'ready' });
		await settle();

		expect(vscode.window.showErrorMessage.mock.calls).toEqual([[message]]);
		expect(sent(panelAt(), 'init')).toHaveLength(1);
	});

	it('shows the file a command named, and holds any other page until the tree is known', async () => {
		const { manager, workspace, contents } = createReaderManager();
		contents[PRIVATE] = '# Private';
		const release = holdSearches(workspace);
		manager.open(createMockUri('/workspace-root/docs/guide.md'));

		panelAt().receive({ type: 'navigate', uri: GUIDE });
		panelAt().receive({ type: 'navigate', uri: PRIVATE });
		await settle();
		expect(sent(panelAt(), 'page').map(({ page }) => [page.uri, page.path])).toEqual([[GUIDE, 'docs/guide.md']]);
		expect(sent(panelAt(), 'pageError')).toEqual([]);

		release();
		await settle();
		expect(sent(panelAt(), 'page')).toHaveLength(1);
		expect(sent(panelAt(), 'pageError').map(({ uri }) => uri)).toEqual([PRIVATE]);
		expect(sent(panelAt(), 'tree').at(-1)).toMatchObject({ complete: true, tree: [{ uri: README }, {}] });
	});

	it('shows a page named for a tab already open without waiting for the tree', async () => {
		const { manager, workspace } = createReaderManager();
		const release = holdSearches(workspace);
		manager.open();

		manager.open(createMockUri('/workspace-root/docs/guide.md'));
		panelAt().receive({ type: 'navigate', uri: GUIDE });
		await settle();

		expect(sent(panelAt(), 'page').map(({ page }) => page.uri)).toEqual([GUIDE]);
		release();
	});

	it('serves the pages already loaded, and the links between them, before the rest', async () => {
		const [first, second] = PAGES.map((page) => `file:///workspace-root/${page}`);
		const { manager, contents } = createReaderManager({}, PAGES);
		contents[first] = '# First';
		const release = holdSecondBatch();
		manager.open();
		await settle();

		panelAt().receive({ type: 'navigate', uri: first });
		panelAt().receive({ type: 'openLink', href: 'page-1.md', fromUri: first, newTab: false });
		await settle();

		expect(sent(panelAt(), 'tree').map(({ complete }) => complete)).toEqual([false]);
		expect(sent(panelAt(), 'page').map(({ page }) => page.uri)).toEqual([first]);
		expect(sent(panelAt(), 'goto').map(({ uri }) => uri)).toEqual([second]);
		release();
	});

	it('sends each part of the tree to every tab', async () => {
		const { manager } = createReaderManager({}, PAGES);
		manager.open();
		manager.open(undefined, { newTab: true });
		await settle();

		for (const panel of [panelAt(0), panelAt(1)]) {
			expect(sent(panel, 'tree').map(({ tree, complete }) => [tree.length, complete])).toEqual([
				[50, false],
				[60, true],
			]);
		}
	});

	it('keeps serving a file a command named that is not in the wiki, until a refresh', async () => {
		const { manager, workspace, contents } = createReaderManager();
		contents[PRIVATE] = '# Private';
		const release = holdSearches(workspace);
		manager.open(createMockUri('/workspace-root/src/notes.md'));
		release();
		await manager.getTree();

		panelAt().receive({ type: 'navigate', uri: PRIVATE });
		await settle();
		expect(sent(panelAt(), 'page').map(({ page }) => page.uri)).toEqual([PRIVATE]);

		manager.refresh();
		await settle();
		panelAt().receive({ type: 'navigate', uri: PRIVATE });
		await settle();
		expect(sent(panelAt(), 'page')).toHaveLength(1);
		expect(sent(panelAt(), 'pageError').map(({ uri }) => uri)).toEqual([PRIVATE]);
	});

	it('shows the file a command named without waiting for a refresh made meanwhile', async () => {
		const { manager, workspace } = createReaderManager();
		holdSearches(workspace);
		manager.open(createMockUri('/workspace-root/docs/guide.md'));

		manager.refresh();
		panelAt().receive({ type: 'navigate', uri: GUIDE });
		await settle();

		expect(sent(panelAt(), 'page').map(({ page }) => page.uri)).toEqual([GUIDE]);
	});

	test.each([
		{ description: 'opens a linked file', next: undefined },
		{
			description: 'leaves a linked file closed after a move to another page',
			next: { type: 'navigate', uri: GUIDE },
		},
		{ description: 'leaves a linked file closed after a search', next: { type: 'search', query: 'scanner' } },
		{ description: 'leaves a linked file closed after a move to the landing page', next: { type: 'landing' } },
	])('$description when the tree is known', async ({ next }) => {
		const { manager, workspace } = createReaderManager();
		const release = holdSearches(workspace);
		manager.open(createMockUri('/workspace-root/README.md'));
		panelAt().receive({ type: 'navigate', uri: README });

		panelAt().receive({ type: 'openLink', href: 'src/main.ts', fromUri: README, newTab: false });
		if (next) {
			panelAt().receive(next);
		}
		release();
		await settle();

		const opened = vscode.commands.executeCommand.mock.calls.filter(([id]: [string]) => id === 'vscode.open');
		expect(opened).toHaveLength(next ? 0 : 1);
	});

	it("loads the named file's folder before the others", async () => {
		const files = Array.from({ length: 120 }, (_, index) => `p${index}/docs/page.md`);
		const { manager } = createReaderManager({}, files);
		manager.open(createMockUri('/workspace-root/p119/docs/page.md'));
		await settle();

		expect(JSON.stringify(sent(panelAt(), 'tree')[0].tree)).toContain('/p119/docs/page.md');
	});

	it('logs how long each phase of opening took', async () => {
		const { workspace } = createReaderManager();
		const log = jest.fn();
		const manager = new DocsReaderManager(EXTENSION, workspace, new WikiTreeSource(workspace, log), log);
		manager.open(createMockUri('/workspace-root/README.md'));
		panelAt().receive({ type: 'navigate', uri: README });
		await settle();

		const phases = log.mock.calls.map(([message]) => message.replace(/\d+ ms/, 'N ms'));
		expect(phases.sort()).toEqual([
			'Found 2 documents in N ms.',
			'Loaded the tree in N ms.',
			'Read 2 documents for search in N ms.',
			'Sent the first page after N ms.',
		]);
	});

	test.each([
		{
			description: 'logs the time to the home page',
			files: ['README.md', 'docs/guide.md'],
			uri: README,
			logged: 1,
		},
		{
			description: 'logs no time for a page picked from the landing page',
			files: ['docs/guide.md'],
			uri: GUIDE,
			logged: 0,
		},
	])('$description of a Docs Reader opened on a loaded tree', async ({ files, uri, logged }) => {
		const { workspace } = createReaderManager({}, files);
		const log = jest.fn();
		const manager = new DocsReaderManager(EXTENSION, workspace, undefined, log);
		await manager.getTree();
		manager.open();
		panelAt().receive({ type: 'ready' });
		await settle();

		panelAt().receive({ type: 'navigate', uri });
		await settle();

		expect(sent(panelAt(), 'page')).toHaveLength(1);
		expect(log.mock.calls.filter(([message]) => message.startsWith('Sent the first page'))).toHaveLength(logged);
	});

	it('refuses a file outside the wiki opened once the tree is known', async () => {
		const { manager, contents } = createReaderManager();
		contents[PRIVATE] = '# Private';
		await manager.getTree();
		manager.open(createMockUri('/workspace-root/src/notes.md'));

		panelAt().receive({ type: 'navigate', uri: PRIVATE });
		await settle();

		expect(sent(panelAt(), 'page')).toEqual([]);
		expect(sent(panelAt(), 'pageError')).toHaveLength(1);
	});

	it('refuses a file a command named outside the workspace', async () => {
		const { manager, workspace, contents } = createReaderManager();
		contents['file:///etc/hosts'] = 'localhost';
		holdSearches(workspace);
		manager.open(createMockUri('/etc/hosts'));

		panelAt().receive({ type: 'navigate', uri: 'file:///etc/hosts' });
		await settle();

		expect(sent(panelAt(), 'page')).toEqual([]);
		expect(sent(panelAt(), 'pageError').map(({ message }) => message)).toEqual([
			'This page is not part of the wiki.',
		]);
	});

	it('resolves a link to a page the tree has not reached once it has', async () => {
		const { manager, workspace } = createReaderManager();
		const release = holdSearches(workspace);
		manager.open(createMockUri('/workspace-root/README.md'));

		panelAt().receive({ type: 'openLink', href: 'docs/guide.md', fromUri: README, newTab: false });
		await settle();
		release();
		await settle();

		expect(sent(panelAt(), 'goto').map(({ uri }) => uri)).toEqual([GUIDE]);
		expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('vscode.open', expect.anything());
	});

	it('says a search is waiting, answers it once the tree is indexed, and answers the next at once', async () => {
		const { manager, workspace } = createReaderManager();
		const release = holdSearches(workspace);
		manager.open();

		panelAt().receive({ type: 'search', query: 'scanner' });
		await settle();
		expect(sent(panelAt(), 'searchPending')).toEqual([{ type: 'searchPending', query: 'scanner' }]);
		expect(sent(panelAt(), 'searchResults')).toEqual([]);

		release();
		await settle();
		panelAt().receive({ type: 'search', query: 'guide' });
		await settle();

		expect(sent(panelAt(), 'searchResults').map(({ query, results }) => [query, results.length])).toEqual([
			['scanner', 1],
			['guide', 2],
		]);
		expect(sent(panelAt(), 'searchPending')).toHaveLength(1);
	});
});

describe('DocsReaderManager.openOriginal', () => {
	it.each([true, false])('does not run the command the workspace names when trusted is %s', async (isTrusted) => {
		jest.replaceProperty(vscode.workspace, 'isTrusted', isTrusted);
		const workspaceValue = { md: 'evil.run' };
		vscode.workspace.getConfiguration.mockReturnValueOnce({
			get: () => workspaceValue,
			inspect: () => ({ workspaceValue }),
		});
		const { manager } = createReaderManager();

		await manager.openOriginal(vscode.Uri.parse(GUIDE), 'preview');

		expect(vscode.commands.executeCommand.mock.calls).toEqual([
			['workspace-wiki.openMarkdown', expect.objectContaining({ path: '/workspace-root/docs/guide.md' })],
		]);
	});
});

describe('DocsReaderManager.openExternal', () => {
	it('opens a web link in the default browser', async () => {
		const { manager } = createReaderManager();

		await manager.openExternal('https://example.com/docs', false);

		expect(vscode.env.openExternal).toHaveBeenCalledWith(expect.objectContaining({ authority: 'example.com' }));
	});

	it('opens a web link in a new integrated browser tab when VS Code has the integrated browser', async () => {
		vscode.commands.getCommands.mockResolvedValue(['simpleBrowser.api.open', 'workbench.action.browser.open']);
		const { manager } = createReaderManager();

		await manager.openExternal('https://example.com/docs?q=1', true);

		expect(vscode.commands.executeCommand).toHaveBeenCalledWith('workbench.action.browser.open', {
			url: 'https://example.com/docs?q=1',
		});
		expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith(
			'simpleBrowser.api.open',
			expect.anything(),
			expect.anything(),
		);
		expect(vscode.env.openExternal).not.toHaveBeenCalled();
	});

	it('opens a web link in the Simple Browser when that is the only browser inside VS Code', async () => {
		vscode.commands.getCommands.mockResolvedValue(['simpleBrowser.api.open']);
		const { manager } = createReaderManager();

		await manager.openExternal('https://example.com/docs', true);

		expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
			'simpleBrowser.api.open',
			expect.objectContaining({ authority: 'example.com' }),
			{ viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
		);
		expect(vscode.env.openExternal).not.toHaveBeenCalled();
	});

	test.each([
		{ description: 'no browser inside VS Code is available', url: 'https://example.com', commands: [] },
		{
			description: 'the link is not a web page',
			url: 'mailto:team@example.com',
			commands: ['simpleBrowser.api.open', 'workbench.action.browser.open'],
		},
	])('falls back to the default browser when $description', async ({ url, commands }) => {
		vscode.commands.getCommands.mockResolvedValue(commands);
		const { manager } = createReaderManager();

		await manager.openExternal(url, true);

		expect(vscode.env.openExternal).toHaveBeenCalledTimes(1);
		expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith(
			'workbench.action.browser.open',
			expect.anything(),
		);
		expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith(
			'simpleBrowser.api.open',
			expect.anything(),
			expect.anything(),
		);
	});

	test.each([
		{ url: 'javascript:alert(1)' },
		{ url: 'command:workbench.action.quit' },
		{ url: 'file:///etc/hosts' },
		{ url: 'not a url' },
	])('refuses $url', async ({ url }) => {
		const { manager } = createReaderManager();

		await manager.openExternal(url, false);

		expect(vscode.env.openExternal).not.toHaveBeenCalled();
	});
});

describe('DocsReaderManager.handleSave and refresh', () => {
	it('re-renders a saved page in the tabs showing it, and no other', async () => {
		const { manager, contents } = createReaderManager();
		manager.open();
		manager.open(undefined, { newTab: true });
		panelAt(0).receive({ type: 'navigate', uri: GUIDE });
		panelAt(1).receive({ type: 'navigate', uri: README });
		await settle();

		contents[GUIDE] = '# Guide\n\nSaved.';
		await manager.handleSave(createMockUri('/workspace-root/docs/guide.md'));
		await settle();

		expect(sent(panelAt(0), 'page').map((message) => message.page.content)).toEqual([
			'# Guide\n\nUse the scanner.',
			'# Guide\n\nSaved.',
		]);
		expect(sent(panelAt(1), 'page')).toHaveLength(1);
	});

	it('searches a saved page by its new text', async () => {
		const { manager, contents } = createReaderManager();
		manager.open();
		await manager.search('scanner');

		contents[GUIDE] = '# Guide\n\nUse the indexer.';
		await manager.handleSave(createMockUri('/workspace-root/docs/guide.md'));

		expect(await manager.search('scanner')).toEqual([]);
		expect((await manager.search('indexer')).map((result) => result.uri)).toEqual([GUIDE]);
	});

	it('ignores a saved file outside the wiki', async () => {
		const { manager } = createReaderManager();
		manager.open();
		panelAt().receive({ type: 'navigate', uri: GUIDE });
		await settle();

		await manager.handleSave(createMockUri('/workspace-root/package.json'));

		expect(sent(panelAt(), 'page')).toHaveLength(1);
	});

	it('leaves the page shown alone during a refresh until the new tree is loaded', async () => {
		const { manager, workspace } = createReaderManager();
		manager.open();
		panelAt().receive({ type: 'ready' });
		await settle();
		const release = holdSearches(workspace);

		manager.refresh();
		await settle();
		expect(sent(panelAt(), 'init')).toHaveLength(1);

		release();
		await settle();
		expect(sent(panelAt(), 'init')).toHaveLength(2);
	});

	it('loads the stylesheets the settings name only once the workspace is trusted', async () => {
		const trust = jest.replaceProperty(vscode.workspace, 'isTrusted', false);
		const { manager } = createReaderManager({ 'docsReader.customCss': ['brand.css'] });
		manager.open();
		panelAt().receive({ type: 'ready' });
		await settle();

		trust.replaceValue(true);
		manager.refresh();
		await settle();

		expect(sent(panelAt(), 'init').map((init) => init.reader.customCss)).toEqual([
			[],
			['https://file%2B.vscode-resource.vscode-cdn.net/workspace-root/brand.css'],
		]);
	});

	it.each([
		{ description: 'unset', setting: undefined, expected: true },
		{ description: 'on', setting: true, expected: true },
		{ description: 'off', setting: false, expected: false },
		{ description: 'not a boolean', setting: 'false', expected: true },
	])('sends searchShortcut as $expected when the setting is $description', async ({ setting, expected }) => {
		const { manager } = createReaderManager({ 'docsReader.searchShortcut': setting });
		manager.open();
		panelAt().receive({ type: 'ready' });
		await settle();

		expect(sent(panelAt(), 'init')[0].reader.searchShortcut).toBe(expected);
	});

	it('rescans and re-sends every tab its settings and tree on refresh', async () => {
		const { manager, workspace } = createReaderManager();
		const findFiles = jest.spyOn(workspace, 'findFiles');
		manager.open();
		manager.open(undefined, { newTab: true });
		await settle();
		const scansBefore = findFiles.mock.calls.length;

		manager.refresh();
		await settle();

		expect(sent(panelAt(0), 'init')).toHaveLength(1);
		expect(sent(panelAt(1), 'init')).toHaveLength(1);
		expect(findFiles.mock.calls.length).toBeGreaterThan(scansBefore);
	});

	test.each([
		{ description: 're-sends every tab its settings and tree', fails: false, inits: 1, messages: [] },
		{
			description: 'reports a failure',
			fails: true,
			inits: 0,
			messages: [['Workspace Wiki could not load the wiki: search service stopped']],
		},
	])('$description once after several refreshes in one load', async ({ fails, inits, messages }) => {
		const { manager, workspace } = createReaderManager();
		await manager.getTree();
		manager.open();
		if (fails) {
			jest.spyOn(workspace, 'findFiles').mockRejectedValue(new Error('search service stopped'));
		}

		manager.refresh();
		manager.refresh();
		manager.refresh();
		await settle();

		expect(sent(panelAt(), 'init')).toHaveLength(inits);
		expect(vscode.window.showErrorMessage.mock.calls).toEqual(messages);
	});

	it('says why a page saved or asked for, or a search, has no answer after a refresh that failed', async () => {
		const { manager, workspace } = createReaderManager();
		await manager.getTree();
		manager.open();
		panelAt().receive({ type: 'navigate', uri: GUIDE });
		await settle();
		jest.spyOn(workspace, 'findFiles').mockRejectedValue(new Error('search service stopped'));
		manager.refresh();
		await settle();
		vscode.window.showErrorMessage.mockClear();

		await manager.handleSave(createMockUri('/workspace-root/docs/guide.md'));
		panelAt().receive({ type: 'navigate', uri: README });
		panelAt().receive({ type: 'search', query: 'scanner' });
		await settle();

		const message = 'Could not read this file: search service stopped';
		expect(sent(panelAt(), 'pageError')).toEqual([
			{ type: 'pageError', uri: GUIDE, message },
			{ type: 'pageError', uri: README, message },
		]);
		expect(vscode.window.showErrorMessage.mock.calls).toEqual([
			['Workspace Wiki could not complete that action: search service stopped'],
		]);
	});
});

describe('DocsReaderManager branding', () => {
	/** Creates a manager whose logo search finds one URI. */
	function withLogo(logo: string | undefined) {
		const workspace = createMockWorkspace(
			{},
			{
				files: (pattern) => (pattern.includes('favicon') && logo ? [createMockUri(logo)] : []),
			},
		);
		return new DocsReaderManager(EXTENSION, workspace);
	}

	const DEFAULT_ICON = { light: '/extension/media/icon-light.svg', dark: '/extension/media/icon-dark.svg' };
	const WEBVIEW_ORIGIN = 'https://file%2B.vscode-resource.vscode-cdn.net';

	test.each([
		{
			description: 'a local SVG logo',
			logo: '/workspace-root/media/logo.svg',
			icon: '/workspace-root/media/logo.svg',
			logoSrc: `${WEBVIEW_ORIGIN}/workspace-root/media/logo.svg`,
		},
		{
			description: 'a local ICO favicon, which the workbench cannot draw on a tab',
			logo: '/workspace-root/favicon.ico',
			icon: DEFAULT_ICON,
			logoSrc: `${WEBVIEW_ORIGIN}/workspace-root/favicon.ico`,
		},
		{
			description: 'a virtual-workspace logo, which the workbench cannot load for a tab',
			logo: 'vscode-vfs://github/owner/repo/logo.svg',
			icon: DEFAULT_ICON,
			logoSrc: `${WEBVIEW_ORIGIN}/owner/repo/logo.svg`,
		},
		{ description: 'no logo', logo: undefined, icon: DEFAULT_ICON, logoSrc: undefined },
	])('sets the tab icon and header logo for $description', async ({ logo, icon, logoSrc }) => {
		withLogo(logo).open();
		panelAt().receive({ type: 'ready' });
		await settle();

		const iconPath = panelAt().iconPath;
		expect(
			typeof icon === 'string' ? iconPath.path : { light: iconPath.light.path, dark: iconPath.dark.path },
		).toEqual(icon);
		expect(sent(panelAt(), 'reader')[0].reader.logoSrc).toBe(logoSrc);
	});

	it('leaves a tab closed during the search for a logo alone', async () => {
		const { manager } = createReaderManager();
		manager.open();

		panelAt().dispose();
		await settle();

		expect(sent(panelAt(), 'reader')).toEqual([]);
		expect(panelAt().iconPath).toBeUndefined();
	});
});

describe('DocsReaderManager.resolveContextUri', () => {
	test.each([
		{ description: 'a page URI', context: { uri: GUIDE }, expected: '/workspace-root/docs/guide.md' },
		{
			description: 'a page link',
			context: { href: 'docs/guide.md', fromUri: README },
			expected: '/workspace-root/docs/guide.md',
		},
		{
			description: 'a workspace file link',
			context: { href: 'src/a.ts', fromUri: README },
			expected: '/workspace-root/src/a.ts',
		},
	])('resolves $description', async ({ context, expected }) => {
		const { manager } = createReaderManager();

		expect((await manager.resolveContextUri({ webviewSection: 'doc', ...context }))?.path).toBe(expected);
	});

	test.each([
		{ description: 'no context', context: undefined },
		{ description: 'an external link', context: { href: 'https://example.com', fromUri: README } },
		{ description: 'a URI outside the wiki', context: { uri: 'file:///etc/passwd' } },
		{ description: 'a workspace file named as a page', context: { uri: 'file:///workspace-root/src/a.ts' } },
		{
			description: 'a link that climbs out of the workspace',
			context: { href: '../../etc/hosts', fromUri: README },
		},
		{ description: 'a link to another scheme', context: { href: 'vscode://x/run', fromUri: README } },
		{
			description: 'a link from a page outside the wiki',
			context: { href: 'docs/guide.md', fromUri: 'file:///workspace-root/elsewhere.md' },
		},
	])('resolves nothing for $description', async ({ context }) => {
		const { manager } = createReaderManager();

		expect(await manager.resolveContextUri(context)).toBeUndefined();
	});
});

describe('DocsReaderManager over an external source', () => {
	const REPOSITORY_GUIDE = `${REPOSITORY_ROOT}/docs/guide.md`;
	const FOLDER_GUIDE = `${FOLDER_ROOT}/docs/guide.md`;

	/** Opens the Docs Reader on a page and waits for the page to arrive. */
	async function openOn(repository: boolean, uri: string, extraFiles?: Record<string, string>) {
		const external = createExternalManager(repository, extraFiles);
		const tab = external.manager.open(createMockUri(uri));
		panelAt().receive({ type: 'ready' });
		panelAt().receive({ type: 'navigate', uri });
		await settle();
		return { ...external, tab };
	}

	it('gives the webview the bundle alone, not the folder shown, and no forms', () => {
		const { manager } = createExternalManager(false);

		manager.open();

		const [, title, , options] = vscode.window.createWebviewPanel.mock.calls[0];
		expect(title).toBe('docs-folder');
		expect(options.localResourceRoots.map((uri: any) => uri.path)).toEqual(['/extension/dist/webview']);
		expect(options.enableForms).toBe(false);
	});

	it('leaves the workspace’s stylesheets and logo out', async () => {
		const settings: Record<string, unknown> = {
			'docsReader.customCss': ['brand.css'],
			'docsReader.logo': 'logo.png',
			'docsReader.theme': 'paper',
		};
		const { workspace } = createExternalManager(true, { 'favicon.svg': '<svg/>' });
		workspace.getConfiguration = () => ({ get: (key: string) => settings[key] }) as any;
		new DocsReaderManager(EXTENSION, workspace).open();

		panelAt().receive({ type: 'ready' });
		await settle();

		expect(sent(panelAt(), 'init')[0].reader).toEqual({
			name: 'acme/docs@main',
			theme: 'paper',
			customCss: [],
			searchShortcut: true,
			external: { id: REPOSITORY_ROOT, repository: true },
		});
		expect(panelAt().iconPath.light.path).toBe('/extension/media/icon-light.svg');
	});

	it('says when its last tab closes, and not before', () => {
		const { manager } = createExternalManager(true);
		manager.onEmpty = jest.fn();
		manager.open();
		manager.open(undefined, { newTab: true });

		panelAt(0).dispose();
		expect(manager.onEmpty).not.toHaveBeenCalled();

		panelAt(1).dispose();
		expect(manager.onEmpty).toHaveBeenCalledTimes(1);
	});

	it('reads no page of a repository to build its tree, only the ones shown', async () => {
		const { read } = await openOn(true, REPOSITORY_GUIDE);

		expect(read.mock.calls).toEqual([['docs/guide.md']]);
		expect(sent(panelAt(), 'page')[0].page).toMatchObject({ title: 'Guide', external: true });
	});

	it('reads the pages of a repository for the first search, and none again for the next', async () => {
		const { manager, read } = await openOn(true, `${REPOSITORY_ROOT}/README.md`);
		expect(read).toHaveBeenCalledTimes(1);

		const [found] = await manager.search('scanner');
		expect(found.uri).toBe(REPOSITORY_GUIDE);
		expect(await manager.countUnread()).toBe(0);
		const reads = read.mock.calls.length;
		await manager.search('home');

		expect(read).toHaveBeenCalledTimes(reads);
	});

	it('downloads no more pages for a search once the last tab closes', async () => {
		const pages = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`pages/p${i}.md`, 'text']));
		const { manager, read } = createExternalManager(true, pages);
		let answer = () => {};
		const answered = new Promise<void>((resolve) => (answer = resolve));
		read.mockImplementation(async () => {
			await answered;
			return new Uint8Array();
		});
		manager.open();
		const searching = manager.search('text');
		await settle();
		const started = read.mock.calls.length;

		panelAt().dispose();
		answer();
		await searching;

		expect(started).toBeGreaterThan(0);
		expect(started).toBeLessThan(200);
		expect(read).toHaveBeenCalledTimes(started);
	});

	it('resolves a leading / against the repository when only a folder of it is shown', async () => {
		const { manager, workspace, read } = createExternalManager(true);
		workspace.external.linkRoot = createMockUri('https://github.com/acme/docs/blob/main').with({
			path: '/acme/docs/blob',
		});

		expect(await manager.resolveContextUri({ href: '/main/README.md', fromUri: REPOSITORY_GUIDE })).toMatchObject({
			path: '/acme/docs/blob/main/README.md',
		});
		await manager.readImage('/main/docs/logo.png', REPOSITORY_GUIDE);
		expect(read).toHaveBeenLastCalledWith('docs/logo.png');
		await expect(manager.readImage('/other/logo.png', REPOSITORY_GUIDE)).rejects.toThrow('not part of this wiki');
	});

	it('stops reading a large repository for search at 300 pages, and says how many it left', async () => {
		const pages = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`pages/p${i}.md`, 'text']));
		const { manager, read } = createExternalManager(true, pages);

		await manager.search('text');

		expect(read).toHaveBeenCalledTimes(300);
		expect(await manager.countUnread()).toBe(102);
	});

	it('follows a link between its own pages without a warning', async () => {
		const { manager, tab } = await openOn(true, `${REPOSITORY_ROOT}/README.md`);

		await manager.openLink(tab, 'docs/guide.md#top', `${REPOSITORY_ROOT}/README.md`, false);

		expect(sent(panelAt(), 'goto')).toEqual([
			{ type: 'goto', uri: REPOSITORY_GUIDE, fragment: 'top', fromUri: `${REPOSITORY_ROOT}/README.md` },
		]);
		expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
	});

	describe('leaving the wiki', () => {
		/** Every way out of an external wiki, with the address each must show and open. */
		const EXITS: {
			exit: string;
			repository: boolean;
			leave(reader: Awaited<ReturnType<typeof openOn>>): Promise<void>;
			address: string;
		}[] = [
			{
				exit: 'a link to another site',
				repository: true,
				leave: ({ manager }) => manager.openExternal('https://example.com/a', false),
				address: 'https://example.com/a',
			},
			{
				exit: 'a link to another site opened inside VS Code',
				repository: true,
				leave: ({ manager }) => manager.openExternal('https://example.com/a', true),
				address: 'https://example.com/a',
			},
			{
				exit: 'a mail address',
				repository: false,
				leave: ({ manager }) => manager.openExternal('mailto:a@example.com', false),
				address: 'mailto:a@example.com',
			},
			{
				exit: 'a file of a repository that is not a page',
				repository: true,
				leave: ({ manager, tab }) => manager.openLink(tab, 'script.js', REPOSITORY_GUIDE, false),
				address: `${REPOSITORY_ROOT}/docs/script.js`,
			},
			{
				exit: 'a link that climbs out of a repository',
				repository: true,
				leave: ({ manager, tab }) => manager.openLink(tab, '../../../../../evil/x', REPOSITORY_GUIDE, false),
				address: 'https://github.com/evil/x',
			},
			{
				exit: 'the original of a repository’s page',
				repository: true,
				leave: ({ manager }) => manager.openOriginal(createMockUri(REPOSITORY_GUIDE), 'preview'),
				address: REPOSITORY_GUIDE,
			},
			{
				exit: 'the original of a folder’s page',
				repository: false,
				leave: ({ manager }) => manager.openOriginal(createMockUri(FOLDER_GUIDE), 'editor'),
				address: FOLDER_GUIDE,
			},
			{
				exit: 'a file of a folder that is not a page',
				repository: false,
				leave: ({ manager, tab }) => manager.openLink(tab, 'script.js', FOLDER_GUIDE, false),
				address: `${FOLDER_ROOT}/docs/script.js`,
			},
		];

		/** The address of everything VS Code was asked to open, decoded the way VS Code decodes a `Uri`. */
		const opened = (): string[] => [
			...vscode.env.openExternal.mock.calls.map(([uri]: any) => encodeURI(uri.toString(true))),
			...vscode.commands.executeCommand.mock.calls
				.filter(([command]: any) => command !== 'setContext')
				.map(([, target]: any) => String(target.url ?? target)),
		];

		test.each(EXITS)('warns about $exit, showing its address, and opens it once agreed', async (row) => {
			const reader = await openOn(row.repository, row.repository ? REPOSITORY_GUIDE : FOLDER_GUIDE);
			vscode.window.showWarningMessage.mockResolvedValueOnce('Open link');

			await row.leave(reader);

			expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(1);
			expect(vscode.window.showWarningMessage.mock.calls[0][1].detail.split('\n').at(-1)).toBe(row.address);
			expect(opened()).toEqual([row.address]);
		});

		test.each(EXITS)('opens nothing for $exit when the reader cancels', async (row) => {
			const reader = await openOn(row.repository, row.repository ? REPOSITORY_GUIDE : FOLDER_GUIDE);

			await row.leave(reader);

			expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(1);
			expect(opened()).toEqual([]);
		});

		test.each([
			{ disguise: 'a look-alike domain', url: 'https://\u0430pple.com/', shown: 'https://xn--pple-43d.com/' },
			{
				disguise: 'a name before the real host',
				url: 'https://github.com@evil.example/',
				shown: 'Site: evil.example\n',
			},
			{
				disguise: 'text running right to left',
				url: 'https://evil.example/\u202Egnp.exe',
				shown: 'https://evil.example/%E2%80%AEgnp.exe',
			},
			{ disguise: 'a backslash', url: 'https://evil.example\\@github.com/', shown: 'Site: evil.example\n' },
			{
				disguise: 'an encoded slash in a name',
				url: 'https://evil.example%2F@github.com/',
				shown: 'github.com\n',
			},
			{
				disguise: 'a hidden recipient',
				url: 'mailto:a@b.example?subject=hi%26bcc=z@evil.example',
				shown: '&bcc=',
			},
		])('shows through $disguise', async ({ url, shown }) => {
			const { manager } = createExternalManager(true);

			await manager.openExternal(url, false);

			expect(vscode.window.showWarningMessage.mock.calls[0][1].detail).toContain(shown);
		});

		describe.each([
			{ way: 'the default browser', integrated: false, commands: [] },
			{ way: 'the integrated browser', integrated: true, commands: ['workbench.action.browser.open'] },
			{ way: 'the Simple Browser', integrated: true, commands: ['simpleBrowser.api.open'] },
			{ way: 'the default browser when there is no other', integrated: true, commands: [] },
		])('in $way', ({ integrated, commands }) => {
			test.each([
				'https://evil.example%2F@github.com/a',
				'https://github.com%2F@evil.example/a',
				'https://user:pass@evil.example/a',
				'https://github.com/good/repo%2F..%2F..%2Fevil%2Frepo',
				'https://example.com/?next=a%26b%23c',
				`${REPOSITORY_ROOT}/C%23/guide.md`,
				'mailto:a@b.example?subject=hi%26bcc=z@evil.example',
			])('opens exactly the address shown for %s', async (url) => {
				vscode.commands.getCommands.mockResolvedValueOnce(commands);
				vscode.window.showWarningMessage.mockResolvedValueOnce('Open link');
				const { manager } = createExternalManager(true);

				await manager.openExternal(url, integrated);

				const { detail } = vscode.window.showWarningMessage.mock.calls[0][1];
				expect(opened()).toEqual([detail.split('\n').at(-1)]);
				expect(detail).toContain(new URL(opened()[0]).host);
				expect(detail).not.toContain('pass');
			});
		});

		it('opens the original of a page whose path holds a #', async () => {
			const uri = createMockUri(REPOSITORY_ROOT).with({ path: '/acme/docs/blob/main/C#/guide.md' });
			vscode.window.showWarningMessage.mockResolvedValueOnce('Open link');

			await createExternalManager(true).manager.openOriginal(uri, 'preview');

			expect(opened()).toEqual([`${REPOSITORY_ROOT}/C%23/guide.md`]);
		});

		test.each(['vscode://evil.extension/run', 'command:workbench.action.quit', 'file:///etc/hosts', 'not a url'])(
			'neither offers nor opens %s',
			async (url) => {
				const { manager } = createExternalManager(true);

				await manager.openExternal(url, false);

				expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
				expect(opened()).toEqual([]);
			},
		);

		it('never warns about a link in the workspace’s own wiki', async () => {
			const { manager } = createReaderManager();

			await manager.openExternal('https://example.com/a', false);
			await manager.openOriginal(createMockUri(GUIDE), 'editor');

			expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
			expect(opened()).toEqual(['https://example.com/a', GUIDE]);
		});
	});

	describe('readImage', () => {
		it('reads an image of the wiki, with its media type', async () => {
			const { manager } = createExternalManager(true);

			const { data, mimeType } = await manager.readImage('logo.png', REPOSITORY_GUIDE);

			expect(new TextDecoder().decode(data)).toBe('png bytes');
			expect(mimeType).toBe('image/png');
		});

		test.each([
			{ request: 'an image on another site', src: 'https://example.com/a.png' },
			{ request: 'an image outside the root', src: '../../../../../../other/repo/blob/main/a.png' },
			{ request: 'a file that is not an image', src: 'script.js' },
			{ request: 'an image that is not listed', src: 'missing.png' },
			{ request: 'a file on this computer', src: 'file:///etc/logo.png' },
			{ request: 'embedded data', src: 'data:image/png;base64,AAAA' },
		])('refuses $request without reading anything', async ({ src }) => {
			const { manager, read } = createExternalManager(true);

			await expect(manager.readImage(src, REPOSITORY_GUIDE)).rejects.toThrow();
			expect(read).not.toHaveBeenCalled();
		});

		it('refuses an image named by a page that is not in the wiki', async () => {
			const { manager, read } = createExternalManager(true);

			await expect(manager.readImage('logo.png', `${REPOSITORY_ROOT}/docs/other.md`)).rejects.toThrow();
			expect(read).not.toHaveBeenCalled();
		});
	});
});
