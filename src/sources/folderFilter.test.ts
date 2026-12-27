import { folderFilter } from './folderFilter';

/** Makes the workspace report settings for the next read. */
function useSettings(settings: Record<string, unknown>) {
	require('vscode').workspace.getConfiguration.mockReturnValueOnce({ get: (key: string) => settings[key] });
}

describe('folderFilter', () => {
	test.each([
		{ path: 'docs', expected: true },
		{ path: 'node_modules', expected: false },
		{ path: 'packages/node_modules', expected: false },
		{ path: '.github', expected: false },
		{ path: 'docs/.private/x', expected: false },
	])('reports $expected for $path by default', ({ path, expected }) => {
		expect(folderFilter()(path)).toBe(expected);
	});

	test.each([
		{ settings: { showHiddenFiles: true }, path: '.github', expected: true },
		{ settings: { showIgnoredFiles: true }, path: 'node_modules', expected: true },
		{ settings: { excludeGlobs: ['**/drafts'] }, path: 'docs/drafts', expected: false },
		{ settings: { excludeGlobs: ['**/drafts'] }, path: 'docs/drafts-2', expected: true },
		{ settings: { maxSearchDepth: 2 }, path: 'a', expected: true },
		{ settings: { maxSearchDepth: 2 }, path: 'a/b', expected: false },
		{ settings: { maxSearchDepth: 0 }, path: 'a/b/c/d/e/f/g/h/i/j/k', expected: true },
	])('reports $expected for $path under $settings', ({ settings, path, expected }) => {
		useSettings(settings);

		expect(folderFilter()(path)).toBe(expected);
	});
});
