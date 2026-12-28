import { matchesGlobPattern } from '@utils';
import { createMockUri, createMockWorkspace } from '../test/mocks';
import { INDEXED_FILES_CONTEXT, loadWikiTree } from './loadWikiTree';

describe('loadWikiTree', () => {
	const files = ['/workspace-root/zeta.md', '/workspace-root/api/index.md', '/workspace-root/README.md'].map(
		createMockUri,
	);

	it('builds the tree from the scan with the configured sort and acronyms', async () => {
		const workspace = createMockWorkspace(
			{ directorySort: 'folders-first', acronymCasing: ['API'], supportedExtensions: ['md'] },
			{ files: (pattern) => files.filter((uri) => matchesGlobPattern(uri.path, [pattern])) },
		);

		const tree = await loadWikiTree(workspace);

		expect(tree.map((node) => node.title)).toEqual(['README', 'API', 'Zeta']);
	});

	it('uses files-first and no acronyms when the workspace has no settings', async () => {
		const workspace = createMockWorkspace(
			{},
			{ files: (pattern) => files.filter((uri) => matchesGlobPattern(uri.path, [pattern])) },
		);
		delete workspace.getConfiguration;

		const tree = await loadWikiTree(workspace);

		expect(tree.map((node) => node.title)).toEqual(['README', 'Zeta', 'Api']);
	});

	it('publishes every file, and no folder, as the indexed-files context key', async () => {
		const vscode = require('vscode');
		const workspace = createMockWorkspace(
			{},
			{ files: (pattern) => files.filter((uri) => matchesGlobPattern(uri.path, [pattern])) },
		);

		await loadWikiTree(workspace);

		expect(vscode.commands.executeCommand).toHaveBeenLastCalledWith(
			'setContext',
			INDEXED_FILES_CONTEXT,
			Object.fromEntries(files.map((uri) => [uri.toString(), true])),
		);
	});

	it('publishes the newest load when an older, slower load finishes after it', async () => {
		const vscode = require('vscode');
		const olderFiles = [createMockUri('/workspace-root/old.md')];
		const newerFiles = [createMockUri('/workspace-root/new.md')];
		let releaseOlder!: () => void;
		const olderGate = new Promise<void>((resolve) => {
			releaseOlder = resolve;
		});
		const olderBase = createMockWorkspace(
			{},
			{ files: (pattern) => olderFiles.filter((uri) => matchesGlobPattern(uri.path, [pattern])) },
		);
		const older = {
			...olderBase,
			findFiles: async (...args: Parameters<typeof olderBase.findFiles>) => {
				await olderGate;
				return olderBase.findFiles(...args);
			},
		};
		const newer = createMockWorkspace(
			{},
			{ files: (pattern) => newerFiles.filter((uri) => matchesGlobPattern(uri.path, [pattern])) },
		);

		const olderLoad = loadWikiTree(older);
		await loadWikiTree(newer);
		releaseOlder();
		await olderLoad;

		expect(vscode.commands.executeCommand).toHaveBeenLastCalledWith('setContext', INDEXED_FILES_CONTEXT, {
			[newerFiles[0].toString()]: true,
		});
	});

	it('publishes an empty index when the scan finds nothing', async () => {
		const vscode = require('vscode');
		const workspace = createMockWorkspace({}, { files: () => [] });

		await loadWikiTree(workspace);

		expect(vscode.commands.executeCommand).toHaveBeenLastCalledWith('setContext', INDEXED_FILES_CONTEXT, {});
	});

	test.each([
		{ kind: 'repository', repository: true, reads: 0, title: 'Zeta' },
		{ kind: 'folder', repository: false, reads: 3, title: 'Named in the page' },
	])('names the pages of a $kind after $reads reads, leaving the context key alone', async (row) => {
		const vscode = require('vscode');
		const contents = { [files[0].toString()]: '---\ntitle: Named in the page\n---\n' };
		const workspace = createMockWorkspace(
			{},
			{ contents, files: (pattern) => files.filter((uri) => matchesGlobPattern(uri.path, [pattern])) },
		);
		const readFile = jest.spyOn(workspace.fs, 'readFile');

		const tree = await loadWikiTree({ ...workspace, external: { name: 'docs', repository: row.repository } });

		expect(tree[1].title).toBe(row.title);
		expect(readFile.mock.calls.filter(([uri]) => files.includes(uri))).toHaveLength(row.reads);
		expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
	});
});
