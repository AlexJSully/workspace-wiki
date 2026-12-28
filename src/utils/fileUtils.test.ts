import { createMockUri } from '../test/mocks';
import {
	expandBraces,
	getDirectoryName,
	getFileName,
	getPathDepth,
	getRelativePath,
	isHiddenPath,
	matchesGlobPattern,
	normalizePath,
	resolveSettingPath,
	toSearchGlob,
} from './fileUtils';

// Mock vscode
jest.mock(
	'vscode',
	() => ({
		workspace: {
			getConfiguration: jest.fn(() => ({
				get: jest.fn(),
			})),
			getWorkspaceFolder: jest.fn(),
			asRelativePath: jest.fn(),
		},
		commands: {
			executeCommand: jest.fn(),
		},
		Uri: {
			file: jest.fn(),
			joinPath: jest.fn((...args: any[]) => require('vscode-uri').Utils.joinPath(...args)),
		},
	}),
	{ virtual: true },
);

describe('fileUtils', () => {
	const mockVscode = require('vscode') as any;

	beforeEach(() => {
		jest.clearAllMocks();
	});

	describe('getRelativePath', () => {
		it('should return relative path when workspace folder exists', () => {
			const mockUri = createMockUri('/workspace/docs/file.md');
			const mockWorkspaceFolder = { uri: { fsPath: '/workspace' } };

			mockVscode.workspace.getWorkspaceFolder.mockReturnValue(mockWorkspaceFolder);
			mockVscode.workspace.asRelativePath.mockReturnValue('docs/file.md');

			const result = getRelativePath(mockUri);

			expect(result).toBe('docs/file.md');
			expect(mockVscode.workspace.asRelativePath).toHaveBeenCalledWith(mockUri, false);
		});

		it('should return fsPath when no workspace folder', () => {
			const mockUri = createMockUri('/some/file.md');

			mockVscode.workspace.getWorkspaceFolder.mockReturnValue(null);

			const result = getRelativePath(mockUri);

			expect(result).toBe('/some/file.md');
		});
	});

	describe('isHiddenPath', () => {
		it('should identify hidden files and directories', () => {
			expect(isHiddenPath('.hidden')).toBe(true);
			expect(isHiddenPath('.gitignore')).toBe(true);
			expect(isHiddenPath('path/.hidden/file.txt')).toBe(true);
			expect(isHiddenPath('/root/.vscode/settings.json')).toBe(true);
		});

		it('should not consider non-hidden paths as hidden', () => {
			expect(isHiddenPath('visible.txt')).toBe(false);
			expect(isHiddenPath('path/to/file.md')).toBe(false);
			expect(isHiddenPath('file.')).toBe(false); // ends with dot
		});

		it('should handle edge cases', () => {
			expect(isHiddenPath('.')).toBe(false); // single dot
			expect(isHiddenPath('..')).toBe(false); // double dot
			expect(isHiddenPath('')).toBe(false);
			expect(isHiddenPath(null as any)).toBe(false);
		});
	});

	describe('normalizePath', () => {
		it('should convert backslashes to forward slashes', () => {
			expect(normalizePath('path\\to\\file.txt')).toBe('path/to/file.txt');
			expect(normalizePath('C:\\Users\\name\\Documents')).toBe('C:/Users/name/Documents');
		});

		it('should leave forward slashes unchanged', () => {
			expect(normalizePath('path/to/file.txt')).toBe('path/to/file.txt');
			expect(normalizePath('/root/docs/readme.md')).toBe('/root/docs/readme.md');
		});

		it('should handle empty or invalid input', () => {
			expect(normalizePath('')).toBe('');
			expect(normalizePath(null as any)).toBe('');
			expect(normalizePath(undefined as any)).toBe('');
		});
	});

	describe('getDirectoryName', () => {
		it('should extract directory name from path', () => {
			expect(getDirectoryName('/root/docs/file.md')).toBe('docs');
			expect(getDirectoryName('path/to/nested/file.txt')).toBe('nested');
			expect(getDirectoryName('C:\\Users\\name\\file.doc')).toBe('name');
		});

		it('should handle root level files', () => {
			expect(getDirectoryName('/file.txt')).toBe('');
			expect(getDirectoryName('file.md')).toBe('');
		});

		it('should handle empty or invalid input', () => {
			expect(getDirectoryName('')).toBe('');
			expect(getDirectoryName(null as any)).toBe('');
		});
	});

	describe('getFileName', () => {
		it('should extract file name from path', () => {
			expect(getFileName('/root/docs/file.md')).toBe('file.md');
			expect(getFileName('path/to/nested/document.txt')).toBe('document.txt');
			expect(getFileName('C:\\Users\\name\\file.doc')).toBe('file.doc');
		});

		it('should handle file names without paths', () => {
			expect(getFileName('file.txt')).toBe('file.txt');
			expect(getFileName('README.md')).toBe('README.md');
		});

		it('should handle empty or invalid input', () => {
			expect(getFileName('')).toBe('');
			expect(getFileName(null as any)).toBe('');
		});
	});

	describe('expandBraces', () => {
		test.each([
			{ pattern: '*.md', expected: ['*.md'] },
			{ pattern: '*.{md,txt}', expected: ['*.md', '*.txt'] },
			{ pattern: '{a,b}/{c,d}', expected: ['a/c', 'a/d', 'b/c', 'b/d'] },
			{ pattern: 'x{a,{b,c}}', expected: ['xa', 'xb', 'xc'] },
			{ pattern: '*.{md}', expected: ['*.md'] },
			{ pattern: 'a{,b}', expected: ['a', 'ab'] },
			{ pattern: 'a{b,c', expected: ['a{b,c'] },
		])('expands $pattern', ({ pattern, expected }) => {
			expect(expandBraces(pattern)).toEqual(expected);
		});

		it('leaves a pattern spelling out more than a thousand alternatives as written, with a warning', () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
			const thousand = `{${Array.from({ length: 1000 }, (_, i) => i).join(',')}}`;

			expect(expandBraces(thousand)).toHaveLength(1000);
			expect(expandBraces(`{x,${thousand}}`)).toEqual([`{x,${thousand}}`]);
			expect(expandBraces(`{${','.repeat(200_000)}}`)).toHaveLength(1);
			expect(expandBraces('{a,b}'.repeat(16))).toEqual(['{a,b}'.repeat(16)]);

			expect(warn).toHaveBeenCalledTimes(3);
			expect(warn).toHaveBeenLastCalledWith(expect.stringContaining('{a,b}{a,b}'));
			warn.mockRestore();
		});

		it('leaves a pattern as written when unwrapping it reads too many characters', () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
			const nested = `${'{'.repeat(20_000)}a${'}'.repeat(20_000)}`;
			const longTail = `{${','.repeat(500)}}${'*a'.repeat(480)}`;

			expect(expandBraces('{{{a}}}')).toEqual(['a']);
			expect(expandBraces(nested)).toEqual([nested]);
			expect(expandBraces(longTail)).toEqual([longTail]);

			expect(warn).toHaveBeenCalledTimes(2);
			expect(warn.mock.calls[0][0].length).toBeLessThan(300);
			warn.mockRestore();
		});
	});

	describe('matchesGlobPattern', () => {
		it('should match simple glob patterns', () => {
			expect(matchesGlobPattern('/docs/file.md', ['**/*.md'])).toBe(true);
			expect(matchesGlobPattern('/src/index.js', ['**/*.js'])).toBe(true);
			expect(matchesGlobPattern('/test/spec.ts', ['**/*.ts'])).toBe(true);
		});

		it('should match directory patterns', () => {
			expect(matchesGlobPattern('/node_modules/pkg/file.js', ['**/node_modules/**'])).toBe(true);
			expect(matchesGlobPattern('/.git/config', ['**/.git/**'])).toBe(true);
		});

		it('should handle single asterisk patterns', () => {
			expect(matchesGlobPattern('/docs/file.md', ['*.md'])).toBe(false);
			expect(matchesGlobPattern('file.md', ['*.md'])).toBe(true);
		});

		it('should handle question mark patterns', () => {
			expect(matchesGlobPattern('/docs/a.md', ['**/?.md'])).toBe(true);
			expect(matchesGlobPattern('/docs/ab.md', ['**/?.md'])).toBe(false);
		});

		it('should be case insensitive', () => {
			expect(matchesGlobPattern('/DOCS/FILE.MD', ['**/*.md'])).toBe(true);
			expect(matchesGlobPattern('/SRC/INDEX.JS', ['**/*.js'])).toBe(true);
		});

		test.each([
			{ path: 'guide.md', pattern: '*.{md,markdown}', expected: true },
			{ path: 'guide.markdown', pattern: '*.{md,markdown}', expected: true },
			{ path: 'guide.mdx', pattern: '*.{md,markdown}', expected: false },
			{ path: '/repo/vendor/a.js', pattern: '{**/vendor/**,**/dist/**}', expected: true },
			{ path: '/repo/src/a.js', pattern: '{**/vendor/**,**/dist/**}', expected: false },
			{ path: '/repo/docs/a.md', pattern: '**/{docs,guides}/*.md', expected: true },
			{ path: '/a/b/docs/c.md', pattern: '**/docs/*.md', expected: true },
			{ path: '/a/mydocs/c.md', pattern: '**/docs/*.md', expected: false },
			{ path: '/a/docs/c.md.bak', pattern: '**/docs/*.md', expected: false },
		])('should match brace alternatives: $path against $pattern', ({ path, pattern, expected }) => {
			expect(matchesGlobPattern(path, [pattern])).toBe(expected);
		});

		test.each([
			{ path: '/docs/a/b.md', pattern: '**/docs/*b.md', expected: false, rule: 'an asterisk stops at a slash' },
			{ path: '/docs/a/b.md', pattern: '**/docs/**b.md', expected: true, rule: 'two asterisks cross one' },
			{ path: '/ab/a/abc', pattern: '**/a*c', expected: true, rule: 'a later folder is tried when one fails' },
			{ path: '/x/ababc', pattern: '**/*abc', expected: true, rule: 'an asterisk takes a repeated start' },
			{
				path: '/a/b/x/b/c',
				pattern: '**/a/**/b/c',
				expected: true,
				rule: 'two asterisks take a repeated folder',
			},
			{ path: 'docs/a.md', pattern: '/docs/*.md', expected: true, rule: 'a leading slash means the root' },
			{
				path: 'x/docs/a.md',
				pattern: '/docs/*.md',
				expected: false,
				rule: 'a leading slash means only the root',
			},
			{ path: 'x/docs/a.md', pattern: 'docs/*.md', expected: true, rule: 'a folder path matches at any folder' },
			{ path: 'xdocs/a.md', pattern: 'docs/*.md', expected: false, rule: 'a folder path starts a folder name' },
			{ path: '/docs', pattern: '**/docs/**', expected: false, rule: 'a folder pattern needs its slash' },
		])('$rule: $path against $pattern', ({ path, pattern, expected }) => {
			expect(matchesGlobPattern(path, [pattern])).toBe(expected);
		});

		// A workspace sets these patterns, so one must not be able to stall the extension.
		test.each([
			{ kind: 'asterisks', path: `/${'a'.repeat(120)}.md`, pattern: `**/${'*a'.repeat(6)}b` },
			{ kind: 'double asterisks', path: `/${'a/'.repeat(60)}c`, pattern: `${'**/a/'.repeat(8)}b` },
			{
				kind: 'alternatives with an asterisk after a double one',
				path: `/${`${'a'.repeat(250)}/`.repeat(4)}x.md`,
				pattern: `{${Array.from({ length: 50 }, (_, i) => `**a*${'a'.repeat(120)}b${i}`).join(',')}}`,
			},
		])('rejects a path in under a second against many $kind', ({ path, pattern }) => {
			const started = performance.now();

			expect(matchesGlobPattern(path, [pattern])).toBe(false);
			expect(performance.now() - started).toBeLessThan(1000);
		});

		it('limits the alternatives of a whole list, and still applies the patterns that fit', () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
			const group = (name: string) => `**/{${Array.from({ length: 600 }, (_, i) => `${name}${i}`).join(',')}}`;
			const patterns = [group('a'), group('b'), '**/{docs,guides}', '**/plain'];

			expect(matchesGlobPattern('/x/a599', patterns)).toBe(true);
			expect(matchesGlobPattern('/x/b0', patterns)).toBe(false);
			expect(matchesGlobPattern('/x/guides', patterns)).toBe(true);
			expect(matchesGlobPattern('/x/plain', patterns)).toBe(true);

			expect(warn).toHaveBeenCalledTimes(1);
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('**/{b0,b1'));
			warn.mockRestore();
		});

		it('gives the same answers after many other lists', () => {
			const patterns = Array.from({ length: 600 }, (_, i) => `**/dir${i}/*.md`);

			for (const pattern of patterns) {
				matchesGlobPattern('/x/a.md', [pattern]);
			}

			expect(matchesGlobPattern('/repo/dir0/a.md', [patterns[0]])).toBe(true);
			expect(matchesGlobPattern('/repo/dir599/a.md', [patterns[599]])).toBe(true);
			expect(matchesGlobPattern('/repo/dir1/a.md', [patterns[0]])).toBe(false);
		});

		it('should handle invalid patterns gracefully', () => {
			expect(matchesGlobPattern('/docs/file.md', ['[invalid'])).toBe(false);
		});

		it('should handle empty or invalid input', () => {
			expect(matchesGlobPattern('', ['**/*.md'])).toBe(false);
			expect(matchesGlobPattern('/file.md', null as any)).toBe(false);
			expect(matchesGlobPattern('/file.md', [])).toBe(false);
		});
	});

	describe('resolveSettingPath', () => {
		const root = createMockUri('/workspace-root');

		test.each([
			{ value: 'brand/logo.svg', expected: '/workspace-root/brand/logo.svg' },
			{ value: './brand/logo.svg', expected: '/workspace-root/brand/logo.svg' },
			{ value: '/brand/logo.svg', expected: '/workspace-root/brand/logo.svg' },
			{ value: '  styles/wiki.css  ', expected: '/workspace-root/styles/wiki.css' },
			{ value: 'a/../b.css', expected: '/workspace-root/b.css' },
			{ value: '', expected: undefined },
			{ value: '   ', expected: undefined },
			{ value: '../outside.css', expected: undefined },
			{ value: 'a/../../outside.css', expected: undefined },
			{ value: '/../../etc/x.css', expected: undefined },
		])('resolves "$value" to $expected', ({ value, expected }) => {
			expect(resolveSettingPath(root, value)?.path).toBe(expected);
		});

		it('keeps the scheme and authority of a virtual workspace', () => {
			const vfsRoot = createMockUri('vscode-vfs://github/owner/repo');

			expect(resolveSettingPath(vfsRoot, 'logo.svg')?.toString()).toBe('vscode-vfs://github/owner/repo/logo.svg');
		});
	});

	describe('getPathDepth', () => {
		it('should calculate path depth correctly', () => {
			expect(getPathDepth('/root')).toBe(1);
			expect(getPathDepth('/root/docs')).toBe(2);
			expect(getPathDepth('/root/docs/nested/file.md')).toBe(4);
			expect(getPathDepth('relative/path/file.txt')).toBe(3);
		});

		it('should handle Windows paths', () => {
			expect(getPathDepth('C:\\Users\\name\\Documents')).toBe(4);
			expect(getPathDepth('D:\\Projects\\myapp\\src\\index.js')).toBe(5);
		});

		it('should handle empty paths', () => {
			expect(getPathDepth('')).toBe(0);
			expect(getPathDepth('/')).toBe(0);
			expect(getPathDepth(null as any)).toBe(0);
		});

		it('should ignore trailing slashes', () => {
			expect(getPathDepth('/root/docs/')).toBe(2);
			expect(getPathDepth('/root/docs/nested/')).toBe(3);
		});
	});

	describe('toSearchGlob', () => {
		// A bare file name has to match at any depth, so it gains a `**/` prefix; a pattern that
		// already spells out path structure is the author's business and passes through untouched.
		test.each([
			{ input: 'doc.go', expected: '**/doc.go', description: 'bare file name' },
			{ input: '*.guide.ts', expected: '**/*.guide.ts', description: 'bare wildcard name' },
			{ input: 'CHANGELOG', expected: '**/CHANGELOG', description: 'extensionless name' },
			{ input: 'docs/notes/*.adoc', expected: 'docs/notes/*.adoc', description: 'path-scoped pattern' },
			{ input: '**/doc.go', expected: '**/doc.go', description: 'already-prefixed pattern' },
			{ input: '/root.md', expected: '/root.md', description: 'root-anchored pattern' },
		])('should convert $description: $input', ({ input, expected }: { input: string; expected: string }) => {
			expect(toSearchGlob(input)).toBe(expected);
		});

		test.each([
			{ input: '', expected: '', description: 'empty string' },
			{ input: null, expected: '', description: 'null' },
			{ input: undefined, expected: '', description: 'undefined' },
			{ input: 123, expected: '', description: 'number' },
		])('should handle $description input', ({ input, expected }: { input: any; expected: string }) => {
			expect(toSearchGlob(input as any)).toBe(expected);
		});

		// A setting is typed by hand, so a Windows user may separate a path pattern with backslashes.
		// Those carry the same meaning and must not be mistaken for a bare file name.
		test.each([
			{ input: 'docs\\notes\\*.adoc', expected: 'docs/notes/*.adoc', description: 'backslash path' },
			{ input: '**\\doc.go', expected: '**/doc.go', description: 'backslash prefixed pattern' },
			{ input: 'docs\\guide.md', expected: 'docs/guide.md', description: 'single backslash' },
		])('should normalize a $description: $input', ({ input, expected }: { input: string; expected: string }) => {
			expect(toSearchGlob(input)).toBe(expected);
		});

		it('should produce a pattern matchesGlobPattern accepts for a nested file', () => {
			expect(matchesGlobPattern('/workspace-root/pkg/doc.go', [toSearchGlob('doc.go')])).toBe(true);
			expect(matchesGlobPattern('/workspace-root/pkg/other.go', [toSearchGlob('doc.go')])).toBe(false);
		});

		it('should match a real path from a backslash-written pattern', () => {
			const pattern = toSearchGlob('docs\\notes\\*.adoc');

			expect(matchesGlobPattern('/workspace-root/docs/notes/spec.adoc', [pattern])).toBe(true);
			expect(matchesGlobPattern('/workspace-root/docs/other/spec.adoc', [pattern])).toBe(false);
		});
	});
});
