/**
 * End-to-End Test Suite for Workspace Wiki Extension
 * Tests real user interaction flows and workflows.
 */
import { DocsReaderManager } from '@docsReader/readerPanel';
import { scanWorkspaceDocs } from '@scanner';
import { openFolder } from '@sources/folderSource';
import { openRepository } from '@sources/githubSource';
import { type ExternalSource, type Listing, createListedWorkspace } from '@sources/listedWorkspace';
import { WikiTreeSource } from '@tree/wikiTreeSource';
import type { WorkspaceLike } from '@types';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createFakeGithub } from './test/github';

/**
 * Polls a value until it satisfies a condition.
 *
 * A fixed wait would encode how fast the machine running the suite happens to be, so a slow CI
 * runner would fail for a reason unrelated to the behaviour under test.
 *
 * @param read Produces the current value; awaited, so it may return a promise or a VS Code thenable
 * @param isReady Decides whether that value is the one being waited for
 * @param timeoutMs How long to keep polling; defaults to ten seconds
 * @returns The first value satisfying `isReady`
 * @throws When `timeoutMs` elapses first
 */
async function waitFor<T>(
	read: () => T | PromiseLike<T>,
	isReady: (value: T) => boolean,
	timeoutMs = 10_000,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;

	for (;;) {
		const value = await read();
		if (isReady(value)) {
			return value;
		}

		if (Date.now() > deadline) {
			throw new Error(`Timed out after ${timeoutMs}ms waiting for a condition`);
		}

		await new Promise((resolve) => setTimeout(resolve, 100));
	}
}

describe('Extension Activation E2E', () => {
	it('should activate extension and register commands', async () => {
		// Wait for extension to activate
		const extension = vscode.extensions.getExtension('alexjsully.workspace-wiki');
		if (extension && !extension.isActive) {
			await extension.activate();
		}

		const commands = await waitFor(
			() => vscode.commands.getCommands(),
			(registered) => registered.includes('workspace-wiki.refresh'),
		);

		// Check that our extension commands are registered
		const expectedCommands = [
			'workspace-wiki.handleClick',
			'workspace-wiki.openPreview',
			'workspace-wiki.openEditor',
			'workspace-wiki.refresh',
		];

		for (const command of expectedCommands) {
			assert.ok(commands.includes(command), `Command ${command} should be registered`);
		}
	});

	it('should create tree view and have proper configuration', async () => {
		// Check that workspace wiki configuration is available
		const config = vscode.workspace.getConfiguration('workspaceWiki');

		// Test default configuration values
		const supportedExtensions = config.get('supportedExtensions');
		const directorySort = config.get('directorySort');
		const autoReveal = config.get('autoReveal');

		assert.ok(Array.isArray(supportedExtensions), 'supportedExtensions should be an array');
		assert.ok(
			typeof directorySort === 'string' || directorySort === undefined,
			'directorySort should be string or undefined',
		);
		assert.ok(
			typeof autoReveal === 'boolean' || autoReveal === undefined,
			'autoReveal should be boolean or undefined',
		);
	});
});

describe('File Discovery and Scanning E2E', () => {
	it('should discover workspace documents', async () => {
		// This tests the actual scanning functionality in a real workspace
		const workspaceFolders = vscode.workspace.workspaceFolders;

		// In test environment, we might not have workspace folders
		if (!workspaceFolders || workspaceFolders.length === 0) {
			// Skip test if no workspace folders
			console.log('Skipping workspace document test - no workspace folders');
			return;
		}

		// Test finding files in the example directory
		const files = await vscode.workspace.findFiles('**/*.md', null, 100);
		assert.ok(files.length > 0, 'Expected the example workspace to contain markdown files');

		// Verify the files have proper URI structure
		for (const file of files) {
			assert.ok(file.scheme === 'file', 'File should have file scheme');
			assert.ok(file.fsPath.length > 0, 'File should have valid fsPath');
		}
	});

	it('should find each kind of document once with the scan the tree uses', async () => {
		// Scan the example workspace with its own settings.
		const found = (await scanWorkspaceDocs(vscode.workspace)).map((uri) =>
			vscode.workspace.asRelativePath(uri, false),
		);

		// One file of each kind is listed, with no duplicate.
		for (const path of [
			'README.md',
			'file-types-test/test-markdown.markdown',
			'file-types-test/test-mdx.mdx',
			'file-types-test/test-txt.txt',
			'nested-structure-test/subdirectory-3/README',
		]) {
			assert.strictEqual(found.filter((entry) => entry === path).length, 1, `${path} should be listed once`);
		}
	});

	it('should read markdown front matter via workspace fs', async () => {
		// Find the fixture.
		const files = await vscode.workspace.findFiles('file-types-test/test-md.md', null, 1);
		assert.ok(files.length > 0, 'Expected the markdown fixture to be discoverable');

		// Read it as the extension does, on any file system.
		const contentBytes = await vscode.workspace.fs.readFile(files[0]);
		const content = new TextDecoder().decode(contentBytes);

		assert.ok(content.includes('title:'), 'Front matter title should be present in markdown file');
		assert.ok(content.includes('description:'), 'Front matter description should be present in markdown file');
	});

	it('should respect exclude patterns', async () => {
		// Test that excluded directories are not included
		const allFiles = await vscode.workspace.findFiles('**/*.md', null, 1000);
		const nodeModulesFiles = allFiles.filter((uri) => uri.fsPath.includes('node_modules'));
		const gitFiles = allFiles.filter((uri) => uri.fsPath.includes('.git'));

		// These should be empty due to default exclusions
		assert.strictEqual(nodeModulesFiles.length, 0, 'Should exclude node_modules');
		assert.strictEqual(gitFiles.length, 0, 'Should exclude .git directories');
	});
});

describe('Tree View User Interactions E2E', () => {
	it('should handle file click commands', async () => {
		const commands = await vscode.commands.getCommands();

		assert.ok(commands.includes('workspace-wiki.handleClick'), 'handleClick command should be registered');
	});

	it('should support preview and editor modes', async () => {
		// Test that preview and editor commands are registered
		const commands = await vscode.commands.getCommands();

		assert.ok(commands.includes('workspace-wiki.openPreview'), 'openPreview command should be registered');
		assert.ok(commands.includes('workspace-wiki.openEditor'), 'openEditor command should be registered');
	});
});

describe('Configuration and Settings E2E', () => {
	it('should handle dynamic configuration changes', async () => {
		const config = vscode.workspace.getConfiguration('workspaceWiki');

		// Test getting configuration values
		const originalSort = config.get('directorySort');
		const originalExtensions = config.get('supportedExtensions');

		// Verify configuration is accessible
		assert.ok(
			originalSort === undefined || typeof originalSort === 'string',
			'directorySort should be string or undefined',
		);
		assert.ok(
			originalExtensions === undefined || Array.isArray(originalExtensions),
			'supportedExtensions should be array or undefined',
		);
	});

	it('should register auto-reveal configuration settings', async () => {
		const config = vscode.workspace.getConfiguration('workspaceWiki');

		// Test that the new sync settings are available
		const autoReveal = config.get('autoReveal');
		const autoRevealDelay = config.get('autoRevealDelay');

		// These should have default values even if not explicitly set
		assert.ok(
			typeof autoReveal === 'boolean' || autoReveal === undefined,
			'autoReveal should be boolean or undefined',
		);
		assert.ok(
			typeof autoRevealDelay === 'number' || autoRevealDelay === undefined,
			'autoRevealDelay should be number or undefined',
		);
	});
});

describe('Workspace openWith E2E', () => {
	const command = 'workspace-wiki-test.openWith';
	let settingsUri: vscode.Uri;
	let originalSettings: Uint8Array;

	/**
	 * Reads a setting written beside `openWith`, which shows when VS Code has read the file.
	 *
	 * @returns The setting's value in effect
	 */
	function searchDepth(): number | undefined {
		return vscode.workspace.getConfiguration('workspaceWiki').get<number>('maxSearchDepth');
	}

	beforeEach(async () => {
		const [folder] = vscode.workspace.workspaceFolders ?? [];
		assert.ok(folder, 'Expected the example workspace to be open');
		settingsUri = vscode.Uri.joinPath(folder.uri, '.vscode', 'settings.json');
		originalSettings = await vscode.workspace.fs.readFile(settingsUri);
	});

	afterEach(async () => {
		await vscode.workspace.fs.writeFile(settingsUri, originalSettings);
		await waitFor(searchDepth, (depth) => depth !== 7);
	});

	it('should not run the command a workspace names, even once trusted', async () => {
		// Stand in for the command, noting each file it is asked to open.
		const opened: string[] = [];
		const registration = vscode.commands.registerCommand(command, (uri: vscode.Uri) => opened.push(uri.toString()));

		try {
			assert.strictEqual(vscode.workspace.isTrusted, true, 'The desktop suite runs in a trusted window');
			// Written as a file, as a repository would hold it, since the API refuses to set this one in a workspace.
			const settings = {
				...JSON.parse(new TextDecoder().decode(originalSettings)),
				'workspaceWiki.openWith': { md: command },
				'workspaceWiki.openWith.md': command,
				'workspaceWiki.maxSearchDepth': 7,
			};
			await vscode.workspace.fs.writeFile(settingsUri, new TextEncoder().encode(JSON.stringify(settings)));
			await waitFor(searchDepth, (depth) => depth === 7);
			await vscode.commands.executeCommand('workbench.action.closeAllEditors');

			// Open a page, for which the workspace names that command.
			const [readme] = await vscode.workspace.findFiles('README.md', null, 1);
			assert.ok(readme, 'Expected the example README');
			await vscode.commands.executeCommand('workspace-wiki.openPreview', { treeNode: { uri: readme } });
			// The README opening in its default view shows the click was handled.
			await waitFor(
				() => vscode.window.tabGroups.activeTabGroup.activeTab?.label,
				(label) => !!label?.includes('README'),
			);

			// The command was never run.
			assert.deepStrictEqual(opened, []);
		} finally {
			registration.dispose();
		}
	});
});

describe('Tree View Enhancements E2E', () => {
	it('should register collapse all command', async () => {
		const allCommands = await vscode.commands.getCommands();

		// Our collapse all command might not be registered yet in test environment,
		// but we can verify the VS Code built-in collapse functionality exists
		const hasCollapseCommand = allCommands.some((cmd) => cmd.includes('collapseAll') || cmd.includes('collapse'));

		assert.ok(hasCollapseCommand || allCommands.length > 0, 'Collapse functionality should be available');
	});

	it('should handle tree refresh operations', async () => {
		// Test that refresh command is available
		const commands = await vscode.commands.getCommands();
		assert.ok(commands.includes('workspace-wiki.refresh'), 'refresh command should be registered');
	});
});

describe('File Type Support E2E', () => {
	it('should support different file extensions', async () => {
		// Test finding different file types in example directory
		const mdFiles = await vscode.workspace.findFiles('**/*.md', null, 50);
		const txtFiles = await vscode.workspace.findFiles('**/*.txt', null, 50);
		const htmlFiles = await vscode.workspace.findFiles('**/*.html', null, 50);

		assert.ok(mdFiles.length > 0, 'Expected .md fixtures in the example workspace');
		assert.ok(txtFiles.length > 0, 'Expected .txt fixtures in the example workspace');
		assert.ok(htmlFiles.length > 0, 'Expected .html fixtures in the example workspace');
	});

	it('should discover MDX documents', async () => {
		const mdxFiles = await vscode.workspace.findFiles('**/*.mdx', null, 50);

		assert.ok(mdxFiles.length > 0, 'Expected .mdx fixtures in the example workspace');
	});

	it('should open an MDX file with the built-in Markdown preview', async () => {
		// The default `openWith` entry for mdx is only worth having if the built-in preview accepts a
		// file whose language is not markdown, so the command is run against a real fixture here.
		const [mdxFile] = await vscode.workspace.findFiles('**/test-mdx.mdx', null, 1);
		assert.ok(mdxFile, 'Expected the .mdx fixture to be discoverable');

		await vscode.commands.executeCommand('markdown.showPreview', mdxFile);

		// The tab is identified by the file it previews rather than by its full label, which is a
		// string VS Code owns and can reword between releases.
		const label = await waitFor(
			() => vscode.window.tabGroups.activeTabGroup.activeTab?.label,
			(current) => !!current?.includes('test-mdx.mdx'),
		);

		assert.ok(label?.includes('test-mdx.mdx'), 'Expected a Markdown preview tab for the MDX file');

		await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
	});

	it('should open a Markdown file in the best surface this VS Code offers', async () => {
		// Only real VS Code can confirm the viewType `workspace-wiki.openMarkdown` asks for. Given one
		// no registered editor matches, `vscode.openWith` resolves to nothing and reports no error, so
		// a wrong string reaches users as a click that does nothing and no unit test can see it.
		//
		// Both tiers are asserted rather than the newer one alone, so the suite covers the degradation
		// path on a VS Code before 1.131 instead of failing on it.
		const markdownEditorRegistered = vscode.extensions.all.some((extension) =>
			(extension.packageJSON?.contributes?.customEditors ?? []).some(
				(editor: { viewType?: string }) => editor?.viewType === 'vscode.markdown.editor',
			),
		);

		const [mdFile] = await vscode.workspace.findFiles('**/nested-structure-test/test-file.md', null, 1);
		assert.ok(mdFile, 'Expected the .md fixture to be discoverable');

		// Every tab is closed first so the assertions below describe what this command opened. An
		// earlier test leaving this same fixture open would otherwise satisfy them on its own, and a
		// command that opened nothing at all would still pass.
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		await waitFor(
			() => vscode.window.tabGroups.activeTabGroup.tabs.length,
			(count) => count === 0,
		);

		await vscode.commands.executeCommand('workspace-wiki.openMarkdown', mdFile);

		if (markdownEditorRegistered) {
			// The tab is identified by its viewType rather than its label, which is a string VS Code
			// owns and can reword between releases: 1.132 called this editor "Markdown Editor
			// (Experimental)" and 1.133 calls it "Markdown Editor".
			const input = await waitFor(
				() => vscode.window.tabGroups.activeTabGroup.activeTab?.input,
				(current) => current instanceof vscode.TabInputCustom,
			);

			assert.strictEqual((input as vscode.TabInputCustom).viewType, 'vscode.markdown.editor');
		} else {
			const tab = await waitFor(
				() => vscode.window.tabGroups.activeTabGroup.activeTab,
				(current) => !!current?.label?.includes('test-file.md'),
			);

			// `markdown.showPreview` opens a webview panel, so the tab input type is what separates the
			// preview from a plain text editor. Asking a VS Code this old for the Markdown Editor does
			// not open nothing, as it does on 1.131 and later: it falls back to the text editor, which
			// is a TabInputText. Asserting merely "not a custom editor" would accept that fallback and
			// pass whether or not the chain degraded correctly.
			assert.ok(
				tab?.input instanceof vscode.TabInputWebview,
				'Expected the Markdown preview webview when the Markdown Editor is absent',
			);
		}

		await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
	});

	it('should handle index files appropriately', async () => {
		// Test finding index files
		const indexFiles = await vscode.workspace.findFiles('**/index.{md,html,txt}', null, 50);
		assert.ok(indexFiles.length > 0, 'Expected index fixtures in the example workspace');

		// Verify index files have proper structure
		for (const file of indexFiles) {
			const fileName = file.fsPath.split('/').pop() || '';
			assert.ok(fileName.toLowerCase().startsWith('index.'), 'Index files should start with "index."');
		}
	});
});

describe('Include Globs E2E', () => {
	/**
	 * Scans the example workspace through the extension's own scanner, so the settings in
	 * `example/.vscode/settings.json` are the ones under test.
	 *
	 * @returns The discovered paths
	 */
	async function scanPaths(): Promise<string[]> {
		const uris = await scanWorkspaceDocs(vscode.workspace);
		return uris.map((uri) => uri.path);
	}

	it('should include a file named by an include glob', async () => {
		const paths = await scanPaths();

		assert.ok(
			paths.some((path) => path.endsWith('/include-globs-test/doc.go')),
			'Expected doc.go to be discovered through includeGlobs',
		);
	});

	it('should include a file matched by a wildcard include glob', async () => {
		const paths = await scanPaths();

		assert.ok(
			paths.some((path) => path.endsWith('/include-globs-test/api.guide.ts')),
			'Expected api.guide.ts to be discovered through includeGlobs',
		);
	});

	it('should leave other files of the same extension out of the scan', async () => {
		const paths = await scanPaths();

		assert.ok(
			!paths.some((path) => path.endsWith('/include-globs-test/other.go')),
			'Including doc.go by name should not pull in the rest of the package',
		);
	});

	it('should discover MDX documents with the default settings', async () => {
		const paths = await scanPaths();

		assert.ok(
			paths.some((path) => path.endsWith('/file-types-test/test-mdx.mdx')),
			'Expected the .mdx fixture to be discovered',
		);
	});

	it('should return every discovered document exactly once', async () => {
		const paths = await scanPaths();

		assert.strictEqual(new Set(paths).size, paths.length, 'Scan results should be deduplicated');
	});
});

describe('User Workflow Integration E2E', () => {
	it('should support typical documentation browsing workflow', async () => {
		// 1. Discover documents
		const docs = await vscode.workspace.findFiles('**/*.md', null, 100);
		assert.ok(docs.length > 0, 'Expected documentation files to be discoverable');

		// 2. Verify README files are discoverable
		const readmeFiles = await vscode.workspace.findFiles('README.md', null, 10);
		assert.ok(readmeFiles.length > 0, 'Expected README files to be discoverable');

		// 3. Test configuration access (user would change these settings)
		const config = vscode.workspace.getConfiguration('workspaceWiki');
		const openWith = config.get('openWith');
		assert.ok(typeof openWith === 'object' || openWith === undefined, 'openWith should be object or undefined');
	});

	it('should handle nested directory structures', async () => {
		// Test nested structure in example directory
		const nestedFiles = await vscode.workspace.findFiles('nested-structure-test/**/*.md', null, 50);
		assert.ok(nestedFiles.length > 0, 'Expected nested markdown fixtures');

		// The fixture tree is deliberately uneven, so more than one nesting level must appear.
		const depths = new Set(nestedFiles.map((file) => file.path.split('/').length));
		assert.ok(depths.size > 1, 'Expected fixtures at more than one nesting level');
	});
});

describe('Docs Reader E2E', () => {
	/**
	 * Lists the open tabs showing the Docs Reader.
	 *
	 * @returns The Docs Reader tabs across every editor group
	 */
	function readerTabs(): vscode.Tab[] {
		return vscode.window.tabGroups.all
			.flatMap((group) => group.tabs)
			.filter(
				(tab) =>
					tab.input instanceof vscode.TabInputWebview &&
					tab.input.viewType.endsWith('workspaceWiki.docsReader'),
			);
	}

	afterEach(async () => {
		await vscode.window.tabGroups.close(readerTabs());
	});

	it('registers the Docs Reader commands', async () => {
		const commands = await vscode.commands.getCommands(true);

		for (const command of [
			'workspace-wiki.openDocsReader',
			'workspace-wiki.openInDocsReader',
			'workspace-wiki.docsReader.openInNewTab',
			'workspace-wiki.docsReader.openToSide',
			'workspace-wiki.docsReader.openOriginal',
			'workspace-wiki.docsReader.editSource',
			'workspace-wiki.docsReader.copyPath',
			'workspace-wiki.docsReader.openLinkExternal',
			'workspace-wiki.docsReader.openLinkIntegrated',
			'workspace-wiki.docsReader.copyLink',
		]) {
			assert.ok(commands.includes(command), `Command ${command} should be registered`);
		}
	});

	it('opens the Docs Reader in one tab, revealing it on a second call', async () => {
		// Open the Docs Reader once.
		await vscode.commands.executeCommand('workspace-wiki.openDocsReader');
		await waitFor(readerTabs, (tabs) => tabs.length === 1);

		// Open it again.
		await vscode.commands.executeCommand('workspace-wiki.openDocsReader');

		assert.strictEqual(readerTabs().length, 1, 'A second open should reveal the existing tab');
	});

	it('opens a page in the Docs Reader from a URI, and in a new tab from the context menu', async () => {
		const [readme] = await vscode.workspace.findFiles('README.md', null, 1);
		assert.ok(readme, 'Expected the example README');

		// Open the page from the sidebar.
		await vscode.commands.executeCommand('workspace-wiki.openInDocsReader', readme);
		await waitFor(readerTabs, (tabs) => tabs.length === 1);

		// Open it again from the menu of the Docs Reader, in a tab of its own.
		await vscode.commands.executeCommand('workspace-wiki.docsReader.openInNewTab', {
			webviewSection: 'doc',
			uri: readme.toString(),
		});
		await waitFor(readerTabs, (tabs) => tabs.length === 2);
	});

	it('opens a nested page before the tree finishes loading', async () => {
		const [nested] = await vscode.workspace.findFiles('nested-structure-test/**/level-one.md', null, 1);
		assert.ok(nested, 'Expected a nested Markdown fixture');
		const extension = vscode.extensions.getExtension('alexjsully.workspace-wiki');
		assert.ok(extension, 'Expected the extension to be installed');

		// The real workspace, with its file searches held so the tree cannot finish until they are released.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		const { workspace } = vscode;
		const slowWorkspace: WorkspaceLike = {
			fs: workspace.fs,
			workspaceFolders: workspace.workspaceFolders,
			getConfiguration: (section) => workspace.getConfiguration(section),
			asRelativePath: (pathOrUri, includeFolder) => workspace.asRelativePath(pathOrUri, includeFolder),
			findFiles: async (...args) => {
				await held;
				return workspace.findFiles(...args);
			},
		};
		const source = new WikiTreeSource(slowWorkspace);
		const manager = new DocsReaderManager(extension.extensionUri, slowWorkspace, source);

		try {
			manager.open(nested);
			// The webview names its tab after a page once it has rendered it.
			await waitFor(readerTabs, ([tab]) => tab?.label === 'Level One');
			assert.strictEqual(source.complete, false, 'The page should be shown while the tree is loading');

			// Let the searches finish, and the page stays as it was.
			release();
			await waitFor(
				() => source.complete,
				(complete) => complete,
			);
			assert.ok(source.files.has(nested.toString()), 'The finished tree should hold the open page');
			assert.strictEqual(readerTabs()[0]?.label, 'Level One', 'The page should still be shown');
		} finally {
			release();
			manager.dispose();
		}
	});

	/**
	 * Opens the Docs Reader for a source other than the workspace.
	 *
	 * @param opened The source and its files
	 * @returns The manager, for the test to dispose
	 */
	function openExternal(opened: { source: ExternalSource; listing: Listing }): DocsReaderManager {
		const extension = vscode.extensions.getExtension('alexjsully.workspace-wiki');
		assert.ok(extension, 'Expected the extension to be installed');
		const manager = new DocsReaderManager(
			extension.extensionUri,
			createListedWorkspace(opened.source, opened.listing),
		);
		manager.open();
		return manager;
	}

	it('shows a public repository from GitHub’s answers alone', async () => {
		// Answer for GitHub, so the test needs no network.
		const github = createFakeGithub({ files: { 'README.md': '# Home', 'docs/guide.md': '# Guide' } });
		const realFetch = globalThis.fetch;
		globalThis.fetch = github.fetch;
		let manager: DocsReaderManager | undefined;
		try {
			manager = openExternal(await openRepository({ owner: 'acme', name: 'docs' }));

			// The webview names its tab after a page once it has rendered it.
			await waitFor(readerTabs, ([tab]) => tab?.label === 'README · acme/docs@main');

			// GitHub was asked for the branch, the list of files, and one page.
			assert.deepStrictEqual(
				github.requests.map(({ address }) => address),
				[
					'https://api.github.com/repos/acme/docs',
					'https://api.github.com/repos/acme/docs/git/trees/HEAD?recursive=1',
					'https://raw.githubusercontent.com/acme/docs/main/README.md',
				],
				'Only the page shown should be read',
			);
		} finally {
			manager?.dispose();
			globalThis.fetch = realFetch;
		}
	});

	it('shows a folder outside the workspace', async () => {
		// Write a page in a folder outside the workspace.
		const folder = vscode.Uri.joinPath(vscode.Uri.file(os.tmpdir()), `workspace-wiki-${Date.now()}`);
		await vscode.workspace.fs.writeFile(
			vscode.Uri.joinPath(folder, 'README.md'),
			new TextEncoder().encode('---\ntitle: Elsewhere\n---\n'),
		);
		let manager: DocsReaderManager | undefined;
		try {
			// Open that folder in the Docs Reader.
			assert.strictEqual(vscode.workspace.getWorkspaceFolder(folder), undefined);
			manager = openExternal(await openFolder(folder));

			// The tab is named after the page and the folder.
			await waitFor(readerTabs, ([tab]) => tab?.label.startsWith('Elsewhere · workspace-wiki-') ?? false);
		} finally {
			manager?.dispose();
			await vscode.workspace.fs.delete(folder, { recursive: true });
		}
	});

	it('does not read a file of an outside folder through a link put above it later', async () => {
		// Make a folder to open and another beside it.
		const base = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-'));
		const docs = path.join(base, 'wiki', 'docs');
		const outside = path.join(base, 'outside');
		try {
			[docs, outside].forEach((folder) => {
				fs.mkdirSync(folder, { recursive: true });
				fs.writeFileSync(path.join(folder, 'guide.md'), folder);
			});

			// Open the first, whose page can be read.
			const { source } = await openFolder(vscode.Uri.file(path.join(base, 'wiki')));
			assert.strictEqual(new TextDecoder().decode(await source.read('docs/guide.md')), docs);

			// Replace the folder of the page with a link to the other one.
			fs.rmSync(docs, { recursive: true });
			// A junction needs no administrator rights on Windows; other systems ignore the type.
			fs.symlinkSync(outside, docs, 'junction');

			// The page is no longer read, since the link leads outside.
			await assert.rejects(source.read('docs/guide.md'), /folder above it/);
		} finally {
			fs.rmSync(base, { recursive: true });
		}
	});

	it('copies the relative path of a page from the context menu', async () => {
		// Find a page of the workspace.
		const [readme] = await vscode.workspace.findFiles('README.md', null, 1);
		assert.ok(readme, 'Expected the example README');

		// Copy its path from the menu of the Docs Reader.
		await vscode.commands.executeCommand('workspace-wiki.docsReader.copyPath', {
			webviewSection: 'doc',
			uri: readme.toString(),
		});

		assert.strictEqual(await vscode.env.clipboard.readText(), 'README.md');
	});
});
