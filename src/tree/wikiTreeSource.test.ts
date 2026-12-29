import { flattenFiles } from '@docsReader/webview/helpers';
import type { TreeNode } from '@types';
import { matchesGlobPattern } from '@utils';
import * as vscode from 'vscode';
import { createMockUri, createMockWorkspace, holdSearches } from '../test/mocks';
import { buildTree } from './buildTree';
import { WikiTreeSource } from './wikiTreeSource';

/** 40 packages of 5 documents each, below a top-level README and two folders with one title between them. */
const PATHS = [
	'README.md',
	'same-title/deep/a.md',
	'same_title/b.md',
	...Array.from({ length: 200 }, (_, index) => `packages/p${index % 40}/docs/page-${index}.md`),
].map((path) => `/workspace-root/${path}`);

/** Creates a workspace whose scan finds the paths in a list, which a test may change. */
function createWorkspace(paths: string[]) {
	return createMockWorkspace(
		{},
		{ files: (pattern) => paths.filter((path) => matchesGlobPattern(path, [pattern])).map(createMockUri) },
	);
}

/** Lists a tree's files as shown: where they are and what they are called, top to bottom. */
function outline(tree: TreeNode[]): string[] {
	return flattenFiles(tree).map((node) => `${node.path}: ${node.title}`);
}

describe('WikiTreeSource', () => {
	it('grows in batches that never move a document, into the tree a single pass builds', async () => {
		const source = new WikiTreeSource(createWorkspace(PATHS));
		const batches: string[][] = [];
		source.onDidChange(() => batches.push(outline(source.tree)));

		await source.load();

		const singlePass = outline(await buildTree(PATHS.map(createMockUri)));
		expect(batches.map((batch) => batch.length)).toEqual([50, 100, 200, PATHS.length]);
		expect(batches[3]).toEqual(singlePass);
		for (const batch of batches) {
			expect(batch).toEqual(singlePass.filter((entry) => batch.includes(entry)));
		}
	});

	it('reads the front matter of each document once', async () => {
		const readFile = jest.mocked(vscode.workspace.fs.readFile);

		await new WikiTreeSource(createWorkspace(PATHS)).load();

		expect(readFile).toHaveBeenCalledTimes(PATHS.length);
	});

	it('places the first batch as the finished tree does, when only later files show which folder is the top', async () => {
		const early = Array.from({ length: 60 }, (_, index) => `/workspace-root/docs/guides/page-${index}.md`);
		const source = new WikiTreeSource(createWorkspace([...early, '/workspace-root/docs/api/v1/auth.md']));
		const roots: string[][] = [];
		source.onDidChange(() => roots.push(source.tree.map((node) => node.name)));

		await source.load();

		expect(roots).toEqual([['guides'], ['api', 'guides']]);
	});

	it('keeps the order of folders with one title when a batch reaches them in another order', async () => {
		const readmes = Array.from({ length: 60 }, (_, index) => `z${index}/README.md`);
		const paths = ['same-title/deep/late.md', 'same_title/README.md', 'same-title/README.md', ...readmes];
		const source = new WikiTreeSource(createWorkspace(paths.map((path) => `/workspace-root/${path}`)));
		const batches: string[][] = [];
		source.onDidChange(() => batches.push(source.tree.slice(0, 2).map((node) => node.name)));

		await source.load();

		expect(batches).toEqual([
			['same-title', 'same_title'],
			['same-title', 'same_title'],
		]);
	});

	it("starts with the target's folder and the READMEs", async () => {
		const DEEP_README = '/workspace-root/packages/p38/docs/deep/er/README.md';
		const source = new WikiTreeSource(createWorkspace([...PATHS, DEEP_README]));
		source.target = createMockUri('/workspace-root/packages/p39/docs/page-39.md');
		let first: string[] = [];
		const listener = source.onDidChange(() => {
			first = [...source.files.keys()];
			listener.dispose();
		});

		await source.load();

		expect(first).toHaveLength(50);
		expect(first).toEqual(
			expect.arrayContaining([
				'file:///workspace-root/README.md',
				`file://${DEEP_README}`,
				...[39, 79, 119, 159, 199].map((page) => `file:///workspace-root/packages/p39/docs/page-${page}.md`),
			]),
		);
	});

	it('adds the folder of a target named between batches to the next batch, and keeps what is loaded', async () => {
		const source = new WikiTreeSource(createWorkspace(PATHS));
		source.target = createMockUri('/workspace-root/packages/p39/docs/page-39.md');
		const late = createMockUri('/workspace-root/packages/p38/docs/page-198.md');
		const batches: string[][] = [];
		source.onDidChange(() => {
			batches.push([...source.files.keys()]);
			source.target = late;
		});

		await source.load();

		expect(batches[0]).not.toContain(late.toString());
		expect(batches[1]).toHaveLength(100);
		expect(batches[1]).toEqual(expect.arrayContaining([late.toString(), ...batches[0]]));
	});

	it('drops the batches of a load that a refresh replaced, and gives its callers the newer tree', async () => {
		const paths = ['/workspace-root/old.md'];
		const workspace = createWorkspace(paths);
		const source = new WikiTreeSource(workspace);
		const seen: string[][] = [];
		source.onDidChange(() => seen.push([...source.files.keys()]));
		const release = holdSearches(workspace);

		const older = source.load();
		source.refresh();
		jest.restoreAllMocks();
		paths.splice(0, 1, '/workspace-root/new.md');
		await source.load();
		// Enough documents for the older load to send batches of its own.
		paths.splice(0, 1, ...PATHS);
		release();

		expect((await older).map((node) => node.name)).toEqual(['new.md']);
		expect(seen).toEqual([['file:///workspace-root/new.md']]);
	});

	it('scans once until a refresh, and keeps showing the old tree while the new one has less', async () => {
		const workspace = createWorkspace(PATHS);
		const findFiles = jest.spyOn(workspace, 'findFiles');
		const source = new WikiTreeSource(workspace);
		await Promise.all([source.load(), source.load()]);
		const scans = findFiles.mock.calls.length;
		await source.load();
		expect(findFiles).toHaveBeenCalledTimes(scans);
		const sizes: number[] = [];
		source.onDidChange(() => sizes.push(flattenFiles(source.tree).length));

		source.refresh();
		expect(source.complete).toBe(false);
		expect(source.tree).not.toEqual([]);
		await source.load();

		expect(findFiles).toHaveBeenCalledTimes(scans * 2);
		expect(sizes).toEqual([PATHS.length]);
	});

	it('drops deleted documents on a refresh', async () => {
		const paths = [...PATHS];
		const source = new WikiTreeSource(createWorkspace(paths));
		await source.load();

		paths.splice(60);
		source.refresh();
		await source.load();

		expect(flattenFiles(source.tree)).toHaveLength(60);
	});

	it('gives the callers of a load that a refresh replaced the newer tree, even if it failed', async () => {
		const workspace = createWorkspace(PATHS);
		const findFiles = jest.spyOn(workspace, 'findFiles').mockRejectedValue(new Error('search service stopped'));
		const source = new WikiTreeSource(workspace);

		const older = source.load();
		findFiles.mockRestore();
		source.refresh();

		expect(flattenFiles(await older)).toHaveLength(PATHS.length);
	});

	it('scans again after a scan that failed', async () => {
		const workspace = createWorkspace(PATHS);
		const findFiles = jest.spyOn(workspace, 'findFiles').mockRejectedValue(new Error('search service stopped'));
		const source = new WikiTreeSource(workspace);

		await expect(source.load()).rejects.toThrow('search service stopped');
		findFiles.mockRestore();
		await source.load();

		expect(source.files.size).toBe(PATHS.length);
	});
});
