import type { TreeNode } from '@types';
import { createMockUri } from '../test/mocks';
import { SearchIndex } from './search';

const node = (path: string, title: string): TreeNode => ({
	type: 'file',
	name: path.split('/').pop() ?? path,
	title,
	path,
	uri: createMockUri(`/workspace-root/${path}`),
});

describe('SearchIndex', () => {
	/** A reader over in-memory files keyed by path, counting reads. */
	function createReader(files: Record<string, string>) {
		return jest.fn(async (uri: { path: string }) => {
			const text = files[uri.path];
			if (text === undefined) {
				throw new Error(`missing ${uri.path}`);
			}
			return new TextEncoder().encode(text);
		});
	}

	it('reads each document once, however many searches follow', async () => {
		const readFile = createReader({ '/workspace-root/a.md': 'alpha', '/workspace-root/b.md': 'beta' });
		const index = new SearchIndex(readFile);
		await index.setFiles([node('a.md', 'A'), node('b.md', 'B')]);

		await index.search('alpha');
		await index.search('beta');

		expect(readFile).toHaveBeenCalledTimes(2);
	});

	test.each([
		{ first: 'older', second: 'newer', readyAfterFirst: false },
		{ first: 'newer', second: 'older', readyAfterFirst: true },
	] as const)(
		'is ready once the newest files are read, when the $first read ends first',
		async ({ first, second, readyAfterFirst }) => {
			const finish = { older: () => {}, newer: () => {} };
			const index = new SearchIndex(async (uri) => {
				await new Promise<void>((resolve) => {
					finish[uri.path === '/workspace-root/older.md' ? 'older' : 'newer'] = resolve;
				});
				return new Uint8Array();
			});
			const reads = {
				older: index.setFiles([node('older.md', 'Older')]),
				newer: index.setFiles([node('newer.md', 'Newer')]),
			};
			expect(index.ready).toBe(false);

			finish[first]();
			await reads[first];
			expect(index.ready).toBe(readyAfterFirst);

			finish[second]();
			await reads[second];
			expect(index.ready).toBe(true);
		},
	);

	it('finds Markdown by its text rather than its syntax', async () => {
		const index = new SearchIndex(
			createReader({ '/workspace-root/a.md': '---\ntitle: x\n---\nSee [the guide](guide.md).' }),
		);
		index.setFiles([node('a.md', 'A')]);

		const [result] = await index.search('guide');

		expect(result.snippet).toBe('See the guide.');
		expect(await index.search('title')).toEqual([]);
	});

	test.each([
		{
			field: 'text',
			query: 'İstanbul',
			title: 'A',
			text: 'To I\u0307stanbul',
		},
		{
			field: 'text',
			query: 'I\u0307stanbul',
			title: 'A',
			text: 'To İstanbul',
		},
		{
			field: 'title',
			query: 'café',
			title: 'Cafe\u0301',
			text: 'Menu',
		},
	])('finds $query in a $field that spells its accents the other way', async ({ query, title, text }) => {
		const index = new SearchIndex(createReader({ '/workspace-root/a.md': text }));
		index.setFiles([node('a.md', title)]);

		const results = await index.search(query);

		expect(results).toHaveLength(1);
	});

	it('finds a term past the 1 MB render limit', async () => {
		const large = `${'filler '.repeat(200_000)}needle at the end`;
		expect(new TextEncoder().encode(large).length).toBeGreaterThan(1024 * 1024);
		const index = new SearchIndex(createReader({ '/workspace-root/big.txt': large }));
		index.setFiles([node('big.txt', 'Big')]);

		const results = await index.search('needle');

		expect(results.map((result) => result.title)).toEqual(['Big']);
		expect(results[0].snippet).toContain('needle at the end');
	});

	it('keeps an unreadable document findable by title, and never reads images or binaries', async () => {
		const readFile = createReader({});
		const index = new SearchIndex(readFile);
		index.setFiles([node('gone.md', 'Gone'), node('logo.png', 'Logo'), node('manual.pdf', 'Manual')]);

		expect((await index.search('gone')).map((result) => result.title)).toEqual(['Gone']);
		expect(readFile).toHaveBeenCalledTimes(1);
	});

	it('counts the documents past its limit, and those it could not read, as searched by title only', async () => {
		const readFile = createReader({ '/workspace-root/a.md': 'alpha', '/workspace-root/c.md': 'alpha' });
		const index = new SearchIndex(readFile);
		await index.setFiles([node('a.md', 'A'), node('gone.md', 'Gone'), node('c.md', 'Third')], 2);

		expect(await index.countUnread()).toBe(2);
		expect((await index.search('alpha')).map((result) => result.title)).toEqual(['A']);
		expect((await index.search('third')).map((result) => result.title)).toEqual(['Third']);
		expect(readFile).toHaveBeenCalledTimes(2);
	});

	it('re-reads every document after the file list changes', async () => {
		const files = { '/workspace-root/a.md': 'old' };
		const readFile = createReader(files);
		const index = new SearchIndex(readFile);
		index.setFiles([node('a.md', 'A')]);
		await index.search('old');

		files['/workspace-root/a.md'] = 'new';
		index.setFiles([node('a.md', 'A')]);

		expect((await index.search('new')).map((result) => result.title)).toEqual(['A']);
	});

	it('starts no more reads once cleared, and reads again when given files', async () => {
		const files = Array.from({ length: 100 }, (_, i) => node(`p${i}.md`, `P${i}`));
		let answer = () => {};
		const answered = new Promise<void>((resolve) => (answer = resolve));
		const readFile = jest.fn(async () => {
			await answered;
			return new TextEncoder().encode('alpha');
		});
		const index = new SearchIndex(readFile);
		const reading = index.setFiles(files);
		const started = readFile.mock.calls.length;

		index.clear();
		answer();
		await reading;

		expect(started).toBeLessThan(files.length);
		expect(readFile).toHaveBeenCalledTimes(started);
		index.setFiles(files);
		expect(await index.search('alpha')).not.toEqual([]);
		expect(await index.countUnread()).toBe(0);
	});

	it('updates one saved document in place', async () => {
		const files = { '/workspace-root/a.md': 'old', '/workspace-root/b.md': 'beta' };
		const readFile = createReader(files);
		const index = new SearchIndex(readFile);
		const a = node('a.md', 'A');
		index.setFiles([a, node('b.md', 'B')]);
		await index.search('old');

		files['/workspace-root/a.md'] = 'Fresh';
		await index.update(a);

		const [result] = await index.search('FRESH');
		expect(result).toMatchObject({ title: 'A', snippet: 'Fresh' });
		expect(await index.search('old')).toEqual([]);
		expect(readFile).toHaveBeenCalledTimes(3);
	});

	it('ignores a save of a document it does not hold', async () => {
		const readFile = createReader({ '/workspace-root/a.md': 'alpha' });
		const index = new SearchIndex(readFile);
		await index.setFiles([]);

		await index.update(node('a.md', 'A'));

		expect(readFile).not.toHaveBeenCalled();
		expect(await index.search('alpha')).toEqual([]);
	});

	it('keeps a save made while the index is being built', async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const files = { '/workspace-root/a.md': 'before' };
		const readFile = jest.fn(async (uri: { path: string }) => {
			await gate;
			return new TextEncoder().encode(files[uri.path as keyof typeof files]);
		});
		const index = new SearchIndex(readFile);
		const a = node('a.md', 'A');
		index.setFiles([a]);

		const building = index.search('before');
		files['/workspace-root/a.md'] = 'after';
		const saving = index.update(a);
		release();
		await Promise.all([building, saving]);

		expect((await index.search('after')).map((result) => result.title)).toEqual(['A']);
		expect(await index.search('before')).toEqual([]);
	});

	it('discards a build that a new file list overtook', async () => {
		let release: () => void = () => undefined;
		const gate = new Promise<void>((resolve) => (release = resolve));
		const readFile = jest.fn(async (uri: { path: string }) => {
			if (uri.path.endsWith('/old.md')) {
				await gate;
			}
			return new TextEncoder().encode('shared term');
		});
		const index = new SearchIndex(readFile);

		const older = index.setFiles([node('old.md', 'Old')]);
		await index.setFiles([node('new.md', 'New')]);
		release();
		await older;

		expect((await index.search('shared')).map((result) => result.title)).toEqual(['New']);
	});

	it('returns results in tree order however the reads interleave', async () => {
		const delays: Record<string, number> = { '/workspace-root/a.md': 3, '/workspace-root/b.md': 0 };
		const readFile = jest.fn(async (uri: { path: string }) => {
			for (let i = 0; i < delays[uri.path]; i++) {
				await Promise.resolve();
			}
			return new TextEncoder().encode('shared term');
		});
		const index = new SearchIndex(readFile);
		index.setFiles([node('a.md', 'Same'), node('b.md', 'Same')]);

		expect((await index.search('term')).map((result) => result.uri)).toEqual([
			'file:///workspace-root/a.md',
			'file:///workspace-root/b.md',
		]);
	});
});
