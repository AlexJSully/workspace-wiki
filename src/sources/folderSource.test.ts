import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { isDiskFolder, openFolder } from './folderSource';
import { MAX_FILE_BYTES } from './listedWorkspace';

describe('isDiskFolder', () => {
	test.each([
		{ address: 'file:///home/me/docs', expected: true },
		{ address: 'vscode-remote://ssh-remote+box/home/me/docs', expected: true },
		{ address: 'file://server/share', expected: false },
		{ address: 'vscode-vfs://github/acme/docs', expected: false },
		{ address: 'https://example.com/docs', expected: false },
		{ address: 'ftp://example.com/docs', expected: false },
	])('reports $expected for $address', ({ address, expected }) => {
		expect(isDiskFolder(vscode.Uri.parse(address))).toBe(expected);
	});
});

describe('openFolder', () => {
	let folder: string;

	/** Writes a file under the test's folder. */
	const write = (name: string, content = 'x') => {
		fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
		fs.writeFileSync(path.join(folder, name), content);
	};

	beforeEach(() => {
		folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-'));
	});

	afterEach(() => {
		fs.rmSync(folder, { recursive: true });
	});

	it('lists files, skipping hidden and excluded folders and links', async () => {
		['README.md', '.gitignore', 'docs/a.md', '.git/config', 'node_modules/x/README.md'].forEach((name) =>
			write(name),
		);
		fs.symlinkSync(os.homedir(), path.join(folder, 'home'));
		fs.symlinkSync(path.join(folder, 'README.md'), path.join(folder, 'linked.md'));

		const { source, listing } = await openFolder(vscode.Uri.file(folder));

		expect([...listing.files.keys()].sort()).toEqual(['.gitignore', 'README.md', 'docs/a.md']);
		expect(source.name).toBe(path.basename(folder));
		expect(source.repository).toBe(false);
	});

	it('gives a Windows folder the address its pages have once parsed from text', async () => {
		jest.mocked(vscode.workspace.fs.readDirectory).mockResolvedValueOnce([]);

		const { source } = await openFolder(vscode.Uri.from({ scheme: 'file', path: '/C:/docs' }));

		expect(source.root.path).toBe(vscode.Uri.parse(source.root.toString()).path);
	});

	it('reads a listed file, but not one replaced by a link or grown past the limit', async () => {
		write('a.md', 'text');
		write('big.md');
		write('swapped.md');
		const { source } = await openFolder(vscode.Uri.file(folder));
		fs.truncateSync(path.join(folder, 'big.md'), MAX_FILE_BYTES + 1);
		fs.rmSync(path.join(folder, 'swapped.md'));
		fs.symlinkSync(path.join(folder, 'a.md'), path.join(folder, 'swapped.md'));

		expect(new TextDecoder().decode(await source.read('a.md'))).toBe('text');
		await expect(source.read('big.md')).rejects.toThrow('larger than');
		await expect(source.read('swapped.md')).rejects.toThrow('regular file');
	});

	it('does not read a file whose folder, at any level, was replaced by a link', async () => {
		write('docs/api/a.md', 'text');
		const { source } = await openFolder(vscode.Uri.file(folder));
		const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-outside-'));
		try {
			fs.mkdirSync(path.join(outside, 'api'));
			fs.writeFileSync(path.join(outside, 'api/a.md'), 'secret');
			await expect(source.read('docs/api/a.md')).resolves.toBeDefined();
			fs.rmSync(path.join(folder, 'docs'), { recursive: true });
			fs.symlinkSync(outside, path.join(folder, 'docs'));

			await expect(source.read('docs/api/a.md')).rejects.toThrow('folder above it');
		} finally {
			fs.rmSync(outside, { recursive: true });
		}
	});

	it('says how many folders could not be read', async () => {
		write('a.md');
		write('locked/b.md');
		const readDirectory = jest.mocked(vscode.workspace.fs.readDirectory);
		const real = readDirectory.getMockImplementation()!;
		// Permissions cannot be taken away portably, so the one folder's refusal is played.
		readDirectory.mockImplementation(async (uri) => {
			if (uri.path.endsWith('/locked')) {
				throw new Error('EACCES');
			}
			return real(uri);
		});

		try {
			const { listing } = await openFolder(vscode.Uri.file(folder));

			expect([...listing.files.keys()]).toEqual(['a.md']);
			expect(listing.notice).toBe('1 folder could not be read.');
		} finally {
			readDirectory.mockImplementation(real);
		}
	});

	it('reads no more folders once cancelled', async () => {
		write('a.md');
		write('docs/b.md');
		const cancel = new AbortController();
		const cancelled = new Error('cancelled');
		const report = jest.fn(() => cancel.abort(cancelled));

		const opening = openFolder(vscode.Uri.file(folder), { signal: cancel.signal, report });

		await expect(opening).rejects.toBe(cancelled);
		expect(report.mock.calls).toEqual([['Files found so far: 1']]);
		expect(vscode.workspace.fs.readDirectory).toHaveBeenCalledTimes(1);
	});

	it('fails when the folder itself cannot be read', async () => {
		await expect(openFolder(vscode.Uri.file(path.join(folder, 'missing')))).rejects.toThrow('ENOENT');
	});

	it('refuses an address that is not on disk, without reading it', async () => {
		await expect(openFolder(vscode.Uri.parse('https://example.com/docs'))).rejects.toThrow('Only a folder');

		expect(vscode.workspace.fs.readDirectory).not.toHaveBeenCalled();
	});
});
