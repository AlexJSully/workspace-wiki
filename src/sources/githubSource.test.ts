import { loadWikiTree } from '@tree/loadWikiTree';
import type { TreeNode } from '@types';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { type FakeRepository, createFakeGithub } from '../test/github';
import { openFolder } from './folderSource';
import { openRepository } from './githubSource';
import { createListedWorkspace } from './listedWorkspace';
import { parseRepository } from './repositorySpec';

const FILES = {
	'README.md': '# Home',
	'docs/guide.md': '# Guide',
	'docs/api/index.md': '# API',
	'docs/logo.png': 'png',
	'packages/core/README.md': '# Core',
	'node_modules/dep/README.md': '# Dep',
	'.github/notes.md': '# Notes',
	'src/index.ts': 'export {};',
};

/** Serves a repository in place of the network. */
function serve(repository: Partial<FakeRepository> = {}) {
	const github = createFakeGithub({ files: FILES, ...repository });
	jest.spyOn(globalThis, 'fetch').mockImplementation(github.fetch);
	return github;
}

/** Reduces a tree to everything but where it is, so trees of two sources can be compared. */
function shapeOf(nodes: TreeNode[]): unknown[] {
	return nodes.map(({ uri: _uri, children, ...node }) => ({
		...node,
		...(children && { children: shapeOf(children) }),
	}));
}

describe('openRepository', () => {
	it('lists a repository with one request for its details and one for its files', async () => {
		const { requests } = serve();

		const { source, listing } = await openRepository(parseRepository('acme/docs'));

		expect(source.name).toBe('acme/docs@main');
		expect(source.root.toString()).toBe('https://github.com/acme/docs/blob/main');
		expect([...listing.files.keys()].sort()).toEqual(Object.keys(FILES).sort());
		expect(listing.notice).toBeUndefined();
		expect(requests.map(({ address }) => address)).toEqual([
			'https://api.github.com/repos/acme/docs',
			'https://api.github.com/repos/acme/docs/git/trees/HEAD?recursive=1',
		]);
	});

	it('asks for the details and the files at the same time', async () => {
		const github = createFakeGithub({ files: FILES });
		let answerAll = () => {};
		const bothAsked = new Promise<void>((resolve) => {
			answerAll = resolve;
		});
		jest.spyOn(globalThis, 'fetch').mockImplementation(async (address, init) => {
			const response = await github.fetch(address, init);
			if (github.requests.length === 2) {
				answerAll();
			}
			await bothAsked;
			return response;
		});

		await expect(openRepository(parseRepository('acme/docs'))).resolves.toMatchObject({
			source: { name: 'acme/docs@main' },
		});
	});

	it('builds the tree a scan of the same files on disk builds', async () => {
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-'));
		try {
			for (const [name, content] of Object.entries(FILES)) {
				fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
				fs.writeFileSync(path.join(folder, name), content);
			}
			const { requests } = serve();
			const repository = await openRepository(parseRepository('acme/docs'));
			const local = await openFolder(vscode.Uri.file(folder));
			const listRequests = requests.length;

			const remoteTree = await loadWikiTree(createListedWorkspace(repository.source, repository.listing));
			const localTree = await loadWikiTree(createListedWorkspace(local.source, local.listing));

			expect(shapeOf(remoteTree)).toEqual(shapeOf(localTree));
			expect(remoteTree.map((node) => node.name)).toEqual(['README.md', 'docs', 'packages']);
			// Building the tree downloads no document.
			expect(requests).toHaveLength(listRequests);
		} finally {
			fs.rmSync(folder, { recursive: true });
		}
	});

	test.each([
		{ input: 'acme/docs/docs', name: 'acme/docs@main/docs' },
		{ input: 'acme/docs@main/docs', name: 'acme/docs@main/docs' },
		{ input: 'https://github.com/acme/docs/tree/main/docs', name: 'acme/docs@main/docs' },
		{ input: 'https://github.com/acme/docs/tree/release/1.0/docs', name: 'acme/docs@release/1.0/docs' },
	])('opens the folder $input names', async ({ input, name }) => {
		serve({ branches: ['main', 'release/1.0', 'release/1.0.1'] });

		const { source, listing } = await openRepository(parseRepository(input));

		expect(source.name).toBe(name);
		expect([...listing.files.keys()].sort()).toEqual(['api/index.md', 'guide.md', 'logo.png']);
	});

	test.each([
		{ short: 'a tag', branches: ['main', 'release/1.0'], tags: ['release'] },
		{ short: 'a branch', branches: ['main', 'release'], tags: ['release/1.0'] },
	])('prefers the longest name, as GitHub does, when $short has the first part of it', async ({ branches, tags }) => {
		// Both readings of the address name a folder that is there.
		const { requests } = serve({ branches, tags, files: { 'docs/new.md': 'x', '1.0/docs/old.md': 'x' } });

		const { source, listing } = await openRepository(parseRepository('acme/docs@release/1.0/docs'));

		expect([...listing.files.keys()]).toEqual(['new.md']);
		expect(source.name).toBe('acme/docs@release/1.0/docs');
		expect(requests.at(-1)?.address).toContain('/git/trees/release%2F1.0?');
	});

	it('reads a file from the branch and folder opened', async () => {
		const { requests } = serve({ branches: ['main', 'release/1.0'] });
		const { source } = await openRepository(parseRepository('acme/docs@release/1.0/docs'));

		const bytes = await source.read('guide.md');

		expect(new TextDecoder().decode(bytes)).toBe('# Guide');
		expect(requests.at(-1)?.address).toBe('https://raw.githubusercontent.com/acme/docs/release/1.0/docs/guide.md');
	});

	it('keeps the top of the repository for links when a folder of it is opened', async () => {
		serve({ branches: ['main', 'release/1.0'] });

		const { source } = await openRepository(parseRepository('acme/docs@release/1.0/docs'));

		expect(source.linkRoot?.toString()).toBe('https://github.com/acme/docs/blob/release/1.0');
	});

	it('leaves symbolic links out', async () => {
		serve({ links: ['secrets.md'] });

		const { listing } = await openRepository(parseRepository('acme/docs'));

		expect(listing.files.has('secrets.md')).toBe(false);
	});

	test.each([
		{ description: 'whole', limit: undefined },
		{ description: 'cut short', limit: 2 },
	])('opens a folder holding only symbolic links as an empty one, from a listing $description', async ({ limit }) => {
		serve({ links: ['linked/a.md'], limit });

		const { listing } = await openRepository(parseRepository('acme/docs/linked'));

		expect(listing.files.size).toBe(0);
	});

	it('leaves out entries whose path would lead elsewhere', async () => {
		const github = createFakeGithub({ files: FILES });
		jest.spyOn(globalThis, 'fetch').mockImplementation(async (address, init) =>
			String(address).includes('/git/trees/')
				? new Response(
						JSON.stringify({
							tree: ['../../x.md', 'a//b.md', '/etc/passwd', 'ok.md', 7].map((entry) => ({
								path: entry,
								type: 'blob',
								sha: 'blob',
							})),
						}),
					)
				: github.fetch(address, init),
		);

		const { listing } = await openRepository(parseRepository('acme/docs'));

		expect([...listing.files.keys()]).toEqual(['ok.md']);
	});

	it('lists folder by folder when the whole listing is cut short, skipping excluded and hidden folders', async () => {
		const { requests } = serve({ limit: 4 });

		const { listing } = await openRepository(parseRepository('acme/docs'));

		expect([...listing.files.keys()].sort()).toEqual([
			'README.md',
			'docs/api/index.md',
			'docs/guide.md',
			'docs/logo.png',
			'packages/core/README.md',
			'src/index.ts',
		]);
		expect(listing.notice).toContain('folder by folder');
		expect(requests.some(({ address }) => address.includes('node_modules'))).toBe(false);
	});

	it('lists a cut-short folder level by level, and only the folder asked for', async () => {
		const { requests } = serve({ limit: 2 });

		const { listing } = await openRepository(parseRepository('acme/docs/docs'));

		expect([...listing.files.keys()].sort()).toEqual(['api/index.md', 'guide.md', 'logo.png']);
		expect(requests.some(({ address }) => address.includes('packages'))).toBe(false);
	});

	it('stops after a set number of listing requests and says folders are missing', async () => {
		const files = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`folder${i}/a.md`, 'x']));
		const { requests } = serve({ files, limit: 10 });

		const { listing } = await openRepository(parseRepository('acme/docs'));

		expect(listing.notice).toContain('some folders are missing');
		expect(requests.length).toBeLessThan(40);
	});

	it('reports how many files it has found, and asks for no more folders once cancelled', async () => {
		const files = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`folder${i}/a.md`, 'x']));
		const { requests } = serve({ files, limit: 10 });
		const cancel = new AbortController();
		const cancelled = new Error('cancelled');
		const reports: string[] = [];

		const opening = openRepository(parseRepository('acme/docs'), {
			signal: cancel.signal,
			report: (message) => {
				reports.push(message);
				if (message.endsWith(' 3')) {
					cancel.abort(cancelled);
				}
			},
		});

		await expect(opening).rejects.toBe(cancelled);
		expect(reports.slice(-3)).toEqual([
			'Listing it folder by folder. Files found so far: 1',
			'Listing it folder by folder. Files found so far: 2',
			'Listing it folder by folder. Files found so far: 3',
		]);
		// The details, the listing cut short, the top level, and three folders.
		expect(requests).toHaveLength(6);
	});

	test.each([
		{ description: 'a repository', input: 'acme/nothing', message: 'no public repository acme/nothing' },
		{ description: 'a branch', input: 'acme/docs@nope', message: 'no branch, tag, or commit named “nope”' },
		{ description: 'a folder', input: 'acme/docs/nope', message: 'no folder “nope” at main' },
		{ description: 'a folder of a branch', input: 'acme/docs@main/nope', message: 'no folder “nope” at main' },
		{ description: 'a folder, for a file', input: 'acme/docs/README.md', message: 'no folder “README.md” at main' },
	])('says which part is missing: $description', async ({ input, message }) => {
		serve();

		await expect(openRepository(parseRepository(input))).rejects.toThrow(message);
	});

	it('passes the rate limit message on', async () => {
		jest.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1' } }),
		);

		await expect(openRepository(parseRepository('acme/docs'))).rejects.toThrow('Try again after');
	});

	it('refuses details naming something that is not a repository', async () => {
		jest.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(JSON.stringify({ full_name: '../../evil', default_branch: 'main' })),
		);

		await expect(openRepository(parseRepository('acme/docs'))).rejects.toThrow('cannot be read');
	});
});
