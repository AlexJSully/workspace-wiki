import { type FakeRepository, createFakeGithub } from './github';

const API = 'https://api.github.com/repos/acme/docs';
const RAW = 'https://raw.githubusercontent.com/acme/docs';
const FILES = { 'README.md': '# Home', 'docs/guide.md': '# Guide', 'docs/deep/a.md': 'A' };

/** Asks a fake GitHub for one address and reads the JSON it answers. */
async function ask(address: string, repository: Partial<FakeRepository> = {}): Promise<any> {
	return (await createFakeGithub({ files: FILES, ...repository }).fetch(address)).json();
}

const entries = ({ tree }: { tree: { path: string; type: string }[] }) =>
	tree.map(({ path, type }) => `${type} ${path}`);

describe('createFakeGithub', () => {
	it('names the repository and its first branch', async () => {
		expect(await ask(API, { branches: ['trunk', 'next'] })).toEqual({
			full_name: 'acme/docs',
			default_branch: 'trunk',
		});
	});

	it('lists one folder, or everything below it', async () => {
		expect(entries(await ask(`${API}/git/trees/main`))).toEqual(['blob README.md', 'tree docs']);
		expect(entries(await ask(`${API}/git/trees/HEAD?recursive=1`))).toEqual([
			'blob README.md',
			'tree docs',
			'blob docs/guide.md',
			'tree docs/deep',
			'blob docs/deep/a.md',
		]);
	});

	it('lists a folder by the hash its parent gave', async () => {
		const { tree } = await ask(`${API}/git/trees/main`);
		const { sha } = tree.find(({ path }: { path: string }) => path === 'docs');

		expect(entries(await ask(`${API}/git/trees/${encodeURIComponent(sha)}`))).toEqual([
			'blob guide.md',
			'tree deep',
		]);
	});

	it('marks symbolic links as GitHub does', async () => {
		const { tree } = await ask(`${API}/git/trees/main`, { links: ['link.md'] });

		expect(tree.map(({ path, mode }: { path: string; mode: string }) => [path, mode])).toEqual([
			['README.md', '100644'],
			['docs', '040000'],
			['link.md', '120000'],
		]);
	});

	it('cuts short only a recursive listing past the limit', async () => {
		expect(await ask(`${API}/git/trees/main?recursive=1`, { limit: 2 })).toMatchObject({
			truncated: true,
			tree: { length: 2 },
		});
		expect(await ask(`${API}/git/trees/main?recursive=1`, { limit: 5 })).toMatchObject({ truncated: false });
		expect(await ask(`${API}/git/trees/main`, { limit: 1 })).toMatchObject({ truncated: false });
	});

	test.each([
		{ type: 'heads', prefix: 'rel', refs: ['refs/heads/release/1'] },
		{ type: 'tags', prefix: 'v', refs: ['refs/tags/v1', 'refs/tags/v2'] },
		{ type: 'tags', prefix: 'none', refs: [] },
	])('finds the $type that start with "$prefix"', async ({ type, prefix, refs }) => {
		const found = await ask(`${API}/git/matching-refs/${type}/${prefix}`, {
			branches: ['main', 'release/1'],
			tags: ['v1', 'v2'],
		});

		expect(found.map(({ ref }: { ref: string }) => ref)).toEqual(refs);
	});

	test.each([
		{ address: `${RAW}/main/docs/guide.md`, status: 200, text: '# Guide' },
		{ address: `${RAW}/main/none.md`, status: 404, text: '' },
		{ address: `${RAW}/other/README.md`, status: 404, text: '' },
		{ address: 'https://api.github.com/repos/acme/other', status: 404, text: '' },
	])('answers $address with $status', async ({ address, status, text }) => {
		const response = await createFakeGithub({ files: FILES }).fetch(address);

		expect(response.status).toBe(status);
		expect(await response.text()).toBe(text);
	});

	it('records every request with its options', async () => {
		const { fetch, requests } = createFakeGithub({ files: FILES });

		await fetch(API, { redirect: 'error' });

		expect(requests).toEqual([{ address: API, init: { redirect: 'error' } }]);
	});
});
