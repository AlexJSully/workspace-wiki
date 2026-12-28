import {
	canOpenOtherSources,
	getIncludeGlobs,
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
			expect(mockConfig.get).toHaveBeenCalledWith('docsReader.openOtherSources', true);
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

	describe('syncOpenWithToSupportedExtensions', () => {
		/**
		 * Points the mock config at one `supportedExtensions` value and one set of user-set
		 * `openWith` entries, leaving the `openWith` default out of the user's scopes the way
		 * VS Code does for a setting nobody overrode.
		 *
		 * @param supportedExtensions The value `get('supportedExtensions')` should report
		 * @param userOpenWith The value `inspect('openWith')` should report as the user's own value
		 */
		function givenSettings(supportedExtensions: unknown, userOpenWith?: Record<string, string>) {
			mockConfig.get.mockImplementation((...args: unknown[]) =>
				args[0] === 'supportedExtensions' ? supportedExtensions : undefined,
			);
			mockConfig.inspect.mockImplementation((...args: unknown[]) =>
				args[0] === 'openWith'
					? {
							defaultValue: { md: 'markdown.showPreview', mdx: 'markdown.showPreview' },
							globalValue: userOpenWith,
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

		it('should ignore the openWith a workspace or folder sets', () => {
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

			expect(mockConfig.update).toHaveBeenCalledWith('supportedExtensions', ['md', 'adoc'], 2);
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
