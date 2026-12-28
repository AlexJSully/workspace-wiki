import * as vscode from 'vscode';
import { type ExternalSource, type Listing, MAX_FILE_BYTES, createListedWorkspace } from './listedWorkspace';

const ROOT = vscode.Uri.parse('https://github.com/acme/docs/blob/main');
const PATHS = ['README.md', 'docs/a.md', 'docs/deep/b.md', 'docs/my file%20.md', 'src/a.ts'];

/** Creates a workspace over a source holding files, whose reads return the path read. */
function createWorkspace(files: Listing['files'] = new Map(PATHS.map((path) => [path, undefined]))) {
	const source: ExternalSource = {
		name: 'acme/docs@main',
		repository: true,
		root: ROOT,
		list: jest.fn(async () => ({ files: new Map([['new.md', undefined]]) })),
		read: jest.fn(async (path) => new TextEncoder().encode(path)),
	};
	return { source, workspace: createListedWorkspace(source, { files }) };
}

const at = (path: string) => vscode.Uri.joinPath(ROOT, path);

describe('createListedWorkspace', () => {
	test.each([
		{ include: '**/*.md', exclude: undefined, expected: PATHS.slice(0, 4) },
		{ include: '**/README', exclude: undefined, expected: [] },
		{ include: '**/*.md', exclude: '{**/deep/**,**/my*}', expected: ['README.md', 'docs/a.md'] },
		{ include: '**/*.md', exclude: '**/deep', expected: ['README.md', 'docs/a.md', 'docs/my file%20.md'] },
		{ include: '**/*.md', exclude: 'docs', expected: ['README.md'] },
		{ include: 'docs/*.md', exclude: undefined, expected: ['docs/a.md', 'docs/my file%20.md'] },
		{ include: 'deep/*.md', exclude: undefined, expected: [] },
	])('finds $include except $exclude', async ({ include, exclude, expected }) => {
		const found = await createWorkspace().workspace.findFiles(include, exclude);

		expect(found.map(String)).toEqual(expected.map((path) => at(path).toString()));
	});

	it('applies every exclude when together they spell out more alternatives than one pattern may', async () => {
		const many = (prefix: string) => `**/{${Array.from({ length: 600 }, (_, i) => `${prefix}${i}`).join(',')}}`;
		const { workspace } = createWorkspace();

		const found = await workspace.findFiles('**/*.md', `{**/deep,${many('a')},${many('b')}}`);

		expect(found.map(String)).not.toContain(at('docs/deep/b.md').toString());
	});

	it('does not split a glob whose text after its first group would be repeated for every part', async () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
		const { workspace } = createWorkspace();

		const found = await workspace.findFiles('**/*.md', `{**/deep${','.repeat(2000)}}${'x'.repeat(2000)}}`);

		expect(found).toHaveLength(4);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('too many {a,b} alternatives'));
		warn.mockRestore();
	});

	it('does not expand an include whose groups multiply past the limit', async () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
		const group = `{${Array.from({ length: 100 }, (_, i) => i).join(',')}}`;
		const { workspace } = createWorkspace();

		expect(await workspace.findFiles(`**/${group}${group}`)).toEqual([]);

		expect(warn).toHaveBeenCalledWith(expect.stringContaining('too many {a,b} alternatives'));
		warn.mockRestore();
	});

	it('reads a listed file', async () => {
		const { workspace } = createWorkspace();

		const bytes = await workspace.fs.readFile(at('docs/my file%20.md'));

		expect(new TextDecoder().decode(bytes)).toBe('docs/my file%20.md');
	});

	test.each([
		{ description: 'an unlisted file', uri: at('.env') },
		{
			description: 'a file of another repository',
			uri: vscode.Uri.parse('https://github.com/acme/other/blob/main/README.md'),
		},
		{
			description: 'the same path on another host',
			uri: ROOT.with({ authority: 'evil.example', path: `${ROOT.path}/README.md` }),
		},
		{ description: 'the same path on disk', uri: vscode.Uri.file(`${ROOT.path}/README.md`) },
	])('does not read $description', async ({ uri }) => {
		const { source, workspace } = createWorkspace();

		await expect(workspace.fs.readFile(uri)).rejects.toMatchObject({ code: 'FileNotFound' });

		expect(source.read).not.toHaveBeenCalled();
	});

	it('does not read a file listed as larger than the limit', async () => {
		const { source, workspace } = createWorkspace(new Map([['big.md', MAX_FILE_BYTES + 1]]));

		await expect(workspace.fs.readFile(at('big.md'))).rejects.toThrow('larger than');

		expect(source.read).not.toHaveBeenCalled();
	});

	it('lists a folder', async () => {
		const { workspace } = createWorkspace();
		const { File, Directory } = vscode.FileType;

		expect(await workspace.fs.readDirectory(ROOT)).toEqual([
			['README.md', File],
			['docs', Directory],
			['src', Directory],
		]);
		expect(await workspace.fs.readDirectory(at('docs/deep'))).toEqual([['b.md', File]]);
	});

	it('gives paths relative to the root', () => {
		expect(createWorkspace().workspace.asRelativePath(at('docs/a.md'))).toBe('docs/a.md');
	});

	it('lists the source again once, only after being told to', async () => {
		const { source, workspace } = createWorkspace();
		await workspace.findFiles('**/*.md');
		expect(source.list).not.toHaveBeenCalled();

		workspace.relist();
		const [first] = await Promise.all([workspace.findFiles('**/*.md'), workspace.findFiles('**/*.ts')]);

		expect(first.map(String)).toEqual([at('new.md').toString()]);
		expect(source.list).toHaveBeenCalledTimes(1);
	});

	test.each([
		{ outdated: true, lists: 2 },
		{ outdated: false, lists: 1 },
	])(
		'lists $lists times when a listing still under way turns out outdated: $outdated',
		async ({ outdated, lists }) => {
			const { source, workspace } = createWorkspace();
			jest.mocked(source.list).mockResolvedValueOnce({
				files: new Map([['old.md', undefined]]),
				outdated: () => outdated,
			});
			workspace.relist();
			const before = workspace.findFiles('**/*.md');

			workspace.relistIfOutdated();
			const after = await workspace.findFiles('**/*.md');

			expect((await before).map(String)).toEqual([at('old.md').toString()]);
			expect(after.map(String)).toEqual([at(outdated ? 'new.md' : 'old.md').toString()]);
			expect(source.list).toHaveBeenCalledTimes(lists);
		},
	);

	it('keeps the files listed before when listing again fails, until told to list again', async () => {
		const { source, workspace } = createWorkspace();
		jest.mocked(source.list).mockRejectedValueOnce(new Error('offline'));
		workspace.relist();

		await expect(workspace.findFiles('**/*.md')).rejects.toThrow('offline');
		await expect(workspace.findFiles('**/*.md')).resolves.toHaveLength(4);
		await expect(workspace.fs.readFile(at('docs/a.md'))).resolves.toBeDefined();

		workspace.relist();
		await expect(workspace.findFiles('**/*.md')).resolves.toHaveLength(1);
	});
});
