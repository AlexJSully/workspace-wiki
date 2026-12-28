import { flattenFiles } from '../helpers';
import { TREES, file, files, fullTree, pages } from './fixtures';

describe('file', () => {
	it('names a node by the last part of its path', () => {
		expect(file('docs/api.html', 'API', { isIndex: true })).toEqual({
			type: 'file',
			name: 'api.html',
			title: 'API',
			path: 'docs/api.html',
			uri: 'file:///workspace-root/docs/api.html',
			isIndex: true,
		});
	});
});

describe('TREES', () => {
	test.each([
		{ fixture: 'default', readmes: 1, nodes: 4 },
		{ fixture: 'noReadme', readmes: 0, nodes: 3 },
		{ fixture: 'empty', readmes: 0, nodes: 0 },
	])('offers $fixture with $readmes top-level READMEs among $nodes entries', ({ fixture, readmes, nodes }) => {
		const tree = TREES[fixture]();

		expect(tree).toHaveLength(nodes);
		expect(tree.filter((node) => node.isReadme)).toHaveLength(readmes);
	});
});

describe('files', () => {
	it('adds content that must not load to a repository alone', () => {
		const path = 'docs/architecture.md';

		expect(files('default', true).get(path)).toContain('https://example.com/badge.svg');
		expect(files('default').get(path)).not.toContain('https://example.com');
	});
});

describe('pages', () => {
	it('holds a page under the same title and path for every file in the tree', () => {
		const all = pages('http://harness.test');

		const listed = flattenFiles(fullTree()).map(({ uri, title, path }) => ({ uri, title, path }));
		const held = listed
			.map(({ uri }) => all.get(uri))
			.map((page) => ({
				uri: page?.uri,
				title: page?.title,
				path: page?.path,
			}));
		expect(held).toEqual(listed);
		expect(all.size).toBe(listed.length);
	});

	test.each([
		{ path: 'README.md', base: 'http://harness.test/fixtures' },
		{ path: 'docs/api.html', base: 'http://harness.test/fixtures/docs' },
	])('loads the images of $path from $base', ({ path, base }) => {
		expect(pages('http://harness.test').get(`file:///workspace-root/${path}`)).toMatchObject({
			resourceBase: base,
			rootBase: 'http://harness.test/fixtures',
		});
	});
});
