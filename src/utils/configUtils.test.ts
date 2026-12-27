import {
	canOpenOtherSources,
	getAcronymCasing,
	getAutoRevealSettings,
	getDefaultOpenMode,
	getDirectorySort,
	getExcludePatterns,
	getIncludeGlobs,
	getMaxSearchDepth,
	getShowHiddenFiles,
	getShowIgnoredFiles,
	getSupportedExtensions,
	getWorkspaceWikiConfig,
	syncOpenWithToSupportedExtensions,
} from './configUtils';

// Override the vscode import
jest.mock(
	'vscode',
	() => ({
		workspace: {
			getConfiguration: jest.fn(() => ({
				get: jest.fn(),
				update: jest.fn(),
				inspect: jest.fn(),
				has: jest.fn(),
			})),
		},
		ConfigurationTarget: {
			Global: 1,
			Workspace: 2,
			WorkspaceFolder: 3,
		},
	}),
	{ virtual: true },
);

describe('configUtils', () => {
	const mockVscode = require('vscode') as any;
	const mockConfig = mockVscode.workspace.getConfiguration();

	beforeEach(() => {
		jest.clearAllMocks();
		mockConfig.get.mockClear();
		mockConfig.update.mockClear();
		mockVscode.workspace.getConfiguration.mockClear();
		mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);
	});

	describe('getWorkspaceWikiConfig', () => {
		it('should return workspace wiki configuration', () => {
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const config = getWorkspaceWikiConfig();

			expect(mockVscode.workspace.getConfiguration).toHaveBeenCalledWith('workspaceWiki');
			expect(config).toBe(mockConfig);
		});
	});

	describe('canOpenOtherSources', () => {
		test.each([
			{ value: true, allowed: true },
			{ value: false, allowed: false },
			{ value: 'yes', allowed: false },
		])('is $allowed when the setting is $value', ({ value, allowed }) => {
			mockConfig.get.mockReturnValue(value);

			expect(canOpenOtherSources()).toBe(allowed);
			expect(mockConfig.get).toHaveBeenCalledWith('site.openOtherSources', true);
		});
	});

	describe('getSupportedExtensions', () => {
		it('should return configured supported extensions', () => {
			mockConfig.get.mockReturnValue(['md', 'txt', 'html']);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const extensions = getSupportedExtensions();

			expect(extensions).toEqual(['md', 'txt', 'html']);
			expect(mockConfig.get).toHaveBeenCalledWith('supportedExtensions');
		});

		it('should return default extensions when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const extensions = getSupportedExtensions();

			expect(extensions).toEqual(['md', 'markdown', 'mdx', 'txt']);
		});
	});

	describe('getIncludeGlobs', () => {
		it('should return configured include globs', () => {
			mockConfig.get.mockReturnValue(['doc.go', '*.guide.ts']);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const globs = getIncludeGlobs();

			expect(globs).toEqual(['doc.go', '*.guide.ts']);
			expect(mockConfig.get).toHaveBeenCalledWith('includeGlobs');
		});

		it('should return no globs when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			expect(getIncludeGlobs()).toEqual([]);
		});

		it.each([
			['a bare string', 'doc.go'],
			['a number', 7],
			['an object', { pattern: 'doc.go' }],
			['an array holding a non-string', ['doc.go', 42]],
		])('should return no globs when the setting is %s', (_label, value) => {
			mockConfig.get.mockReturnValue(value);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			expect(getIncludeGlobs()).toEqual([]);
		});
	});

	describe('getExcludePatterns', () => {
		it('should return configured exclude patterns', () => {
			const customPatterns = ['**/build/**', '**/temp/**'];
			mockConfig.get.mockReturnValue(customPatterns);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const patterns = getExcludePatterns();

			expect(patterns).toEqual(customPatterns);
		});

		it('should return default exclude patterns when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const patterns = getExcludePatterns();

			expect(patterns).toEqual([
				'**/node_modules/**',
				'**/.git/**',
				'**/dist/**',
				'**/build/**',
				'**/out/**',
				'**/.vscode/**',
				'**/.vs/**',
				'**/target/**',
				'**/.next/**',
				'**/.nuxt/**',
				'**/coverage/**',
				'**/.nyc_output/**',
				'**/temp/**',
				'**/tmp/**',
				'**/.cache/**',
				'**/bin/**',
				'**/obj/**',
				'**/packages/**',
				'**/.angular/**',
				'**/vendor/**',
				'**/deps/**',
				'**/_site/**',
				'**/.jekyll-cache/**',
				'**/.sass-cache/**',
				'**/public/**',
				'**/.docusaurus/**',
				'**/docs/.vitepress/cache/**',
				'**/docs/.vitepress/dist/**',
			]);
		});
	});

	describe('getDirectorySort', () => {
		it('should return configured directory sort', () => {
			mockConfig.get.mockReturnValue('folders-first');
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const sort = getDirectorySort();

			expect(sort).toBe('folders-first');
		});

		it('should return default sort when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const sort = getDirectorySort();

			expect(sort).toBe('files-first');
		});
	});

	describe('getAcronymCasing', () => {
		it('should return configured acronym casing', () => {
			const acronyms = ['API', 'HTML', 'CSS'];
			mockConfig.get.mockReturnValue(acronyms);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const result = getAcronymCasing();

			expect(result).toEqual(acronyms);
		});

		it('should return empty array when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const result = getAcronymCasing();

			expect(result).toEqual([]);
		});
	});

	describe('getAutoRevealSettings', () => {
		it('should return configured auto-reveal settings', () => {
			mockConfig.get.mockImplementation((...args: unknown[]) => {
				const key = args[0] as string;
				if (key === 'autoReveal') {
					return false;
				}
				if (key === 'autoRevealDelay') {
					return 1000;
				}
				return undefined;
			});
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const settings = getAutoRevealSettings();

			expect(settings).toEqual({ enabled: false, delay: 1000 });
		});

		it('should return default auto-reveal settings when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const settings = getAutoRevealSettings();

			expect(settings).toEqual({ enabled: true, delay: 500 });
		});
	});

	describe('getDefaultOpenMode', () => {
		it('should return configured default open mode', () => {
			mockConfig.get.mockReturnValue('editor');
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const mode = getDefaultOpenMode();

			expect(mode).toBe('editor');
		});

		it('should return default open mode when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const mode = getDefaultOpenMode();

			expect(mode).toBe('preview');
		});
	});

	describe('getMaxSearchDepth', () => {
		it('should return configured max search depth', () => {
			mockConfig.get.mockReturnValue(5);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const depth = getMaxSearchDepth();

			expect(depth).toBe(5);
		});

		it('should return default max search depth when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const depth = getMaxSearchDepth();

			expect(depth).toBe(10);
		});
	});

	describe('getShowHiddenFiles', () => {
		it('should return configured show hidden files setting', () => {
			mockConfig.get.mockReturnValue(true);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const result = getShowHiddenFiles();

			expect(result).toBe(true);
		});

		it('should return default show hidden files setting when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const result = getShowHiddenFiles();

			expect(result).toBe(false);
		});
	});

	describe('getShowIgnoredFiles', () => {
		it('should return configured show ignored files setting', () => {
			mockConfig.get.mockReturnValue(true);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const result = getShowIgnoredFiles();

			expect(result).toBe(true);
		});

		it('should return default show ignored files setting when not configured', () => {
			mockConfig.get.mockReturnValue(undefined);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			const result = getShowIgnoredFiles();

			expect(result).toBe(false);
		});
	});

	describe('syncOpenWithToSupportedExtensions', () => {
		/**
		 * Points the mock config at one `supportedExtensions` value and one set of user-set
		 * `openWith` entries, leaving the `openWith` default out of the user's scopes the way
		 * VS Code does for a setting nobody overrode.
		 *
		 * @param supportedExtensions The value `get('supportedExtensions')` should report
		 * @param userOpenWith The value `inspect('openWith')` should report as the workspace scope
		 */
		function givenSettings(supportedExtensions: unknown, userOpenWith?: Record<string, string>) {
			mockConfig.get.mockImplementation((...args: unknown[]) =>
				args[0] === 'supportedExtensions' ? supportedExtensions : undefined,
			);
			mockConfig.inspect.mockImplementation((...args: unknown[]) =>
				args[0] === 'openWith'
					? {
							defaultValue: { md: 'markdown.showPreview', mdx: 'markdown.showPreview' },
							workspaceValue: userOpenWith,
						}
					: undefined,
			);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);
		}

		it('should add openWith extensions to supportedExtensions', () => {
			givenSettings(['md', 'txt'], { md: 'markdown.preview', html: 'browser.open', pdf: 'pdf.viewer' });

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).toHaveBeenCalledWith(
				'supportedExtensions',
				['md', 'txt', 'html', 'pdf'],
				2, // vscode.ConfigurationTarget.Workspace
			);
		});

		it('should not update when no new extensions', () => {
			givenSettings(['md', 'txt'], { md: 'markdown.preview', txt: 'vscode.open' });

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).not.toHaveBeenCalled();
		});

		it('should handle empty openWith', () => {
			givenSettings(['md', 'txt'], {});

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).not.toHaveBeenCalled();
		});

		it('should not rewrite settings for an openWith key that only exists as a default', () => {
			// `mdx` is in the contributed default and in no user scope, so it is not a request to
			// widen a list the user wrote themselves.
			givenSettings(['md', 'markdown', 'txt'], undefined);

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).not.toHaveBeenCalled();
		});

		it('should merge user openWith scopes with workspace folder winning', () => {
			mockConfig.get.mockImplementation((...args: unknown[]) =>
				args[0] === 'supportedExtensions' ? ['md'] : undefined,
			);
			mockConfig.inspect.mockImplementation((...args: unknown[]) =>
				args[0] === 'openWith'
					? {
							defaultValue: { md: 'markdown.showPreview' },
							globalValue: { adoc: 'asciidoc.preview' },
							workspaceValue: { rst: 'rst.preview' },
							workspaceFolderValue: { org: 'org.preview' },
						}
					: undefined,
			);
			mockVscode.workspace.getConfiguration.mockReturnValue(mockConfig);

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).toHaveBeenCalledWith('supportedExtensions', ['md', 'adoc', 'rst', 'org'], 2);
		});

		it('should handle undefined supportedExtensions', () => {
			givenSettings(undefined, { md: 'markdown.preview', html: 'browser.open' });

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).toHaveBeenCalledWith(
				'supportedExtensions',
				['md', 'markdown', 'mdx', 'txt', 'html'],
				2, // vscode.ConfigurationTarget.Workspace
			);
		});

		it('should handle invalid supportedExtensions type', () => {
			givenSettings('invalid', { md: 'markdown.preview' });

			syncOpenWithToSupportedExtensions();

			expect(mockConfig.update).toHaveBeenCalledWith(
				'supportedExtensions',
				['md', 'markdown', 'mdx', 'txt'],
				2, // vscode.ConfigurationTarget.Workspace
			);
		});

		it('should not surface a rejected settings write', async () => {
			givenSettings(['md'], { html: 'browser.open' });
			mockConfig.update.mockRejectedValue(new Error('workspace is not writable'));
			const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});

			expect(() => syncOpenWithToSupportedExtensions()).not.toThrow();
			await Promise.resolve();

			expect(consoleError).toHaveBeenCalledWith(
				'[WorkspaceWiki] Failed to sync supportedExtensions:',
				expect.any(Error),
			);
			consoleError.mockRestore();
		});
	});
});
