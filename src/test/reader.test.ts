import { createMockUri } from './mocks';
import {
	FOLDER_ROOT,
	GUIDE,
	README,
	REPOSITORY_ROOT,
	createExternalManager,
	createReaderManager,
	panelAt,
	sent,
	settle,
} from './reader';

describe('settle', () => {
	it('waits for work spread over several turns of the event loop', async () => {
		let turns = 0;
		const work = (async () => {
			for (; turns < 5; turns++) {
				await new Promise((resolve) => setImmediate(resolve));
			}
		})();

		await settle();

		expect(turns).toBe(5);
		await work;
	});
});

describe('createReaderManager', () => {
	it('finds the files named, and reads contents a test can change', async () => {
		const { workspace, contents } = createReaderManager({}, ['README.md']);
		contents[README] = 'Changed';

		const files = await workspace.findFiles('**/*.md');

		expect(files.map(String)).toEqual([README]);
		expect(new TextDecoder().decode(await workspace.fs.readFile(files[0]))).toBe('Changed');
	});

	it('opens a Docs Reader whose panel and messages a test can read', async () => {
		const { manager } = createReaderManager();

		await manager.open(createMockUri(GUIDE));
		const panel = panelAt();
		await panel.receive({ type: 'ready' });
		await settle();

		expect(sent(panel, 'init')).toEqual([expect.objectContaining({ route: { kind: 'page', uri: GUIDE } })]);
		expect(sent(panel, 'pageError')).toEqual([]);
	});
});

describe('createExternalManager', () => {
	test.each([
		{ source: 'repository', repository: true, root: REPOSITORY_ROOT },
		{ source: 'folder', repository: false, root: FOLDER_ROOT },
	])('lists a $source at its own address, and records each file read', async ({ repository, root: expected }) => {
		const { root, workspace, read } = createExternalManager(repository, { 'extra.md': '# Extra' });
		expect(root).toBe(expected);

		const extra = (await workspace.findFiles('**/*.md')).find((uri) => uri.path.endsWith('/extra.md'))!;
		const text = new TextDecoder().decode(await workspace.fs.readFile(extra));

		expect(text).toBe('# Extra');
		expect(read.mock.calls.map(([path]) => path)).toEqual(['extra.md']);
	});
});
