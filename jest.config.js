/** The tests that need a browser page: the Docs Reader's webview, and the browser features added to jsdom for it. */
const WEBVIEW_TESTS = ['<rootDir>/src/docsReader/webview/**/*.test.ts', '<rootDir>/src/test/browserApis.test.ts'];

/** Settings both projects share. */
const shared = {
	preset: 'ts-jest',
	testPathIgnorePatterns: [
		'/node_modules/',
		'.*\\.e2e\\.test\\.(ts|tsx)$', // Exclude E2E tests from Jest
	],
	clearMocks: true,
	restoreMocks: true,
	transform: {
		'^.+\.(ts|tsx)$': [
			'ts-jest',
			{
				tsconfig: 'tsconfig.json',
			},
		],
	},
	moduleNameMapper: {
		'^@/(.*)$': '<rootDir>/src/$1',
		'^@types$': '<rootDir>/src/types',
		'^@scanner$': '<rootDir>/src/scanner',
		'^@scanner/(.*)$': '<rootDir>/src/scanner/$1',
		'^@docsReader$': '<rootDir>/src/docsReader',
		'^@docsReader/(.*)$': '<rootDir>/src/docsReader/$1',
		'^@sources$': '<rootDir>/src/sources',
		'^@sources/(.*)$': '<rootDir>/src/sources/$1',
		'^@controllers$': '<rootDir>/src/controllers',
		'^@controllers/(.*)$': '<rootDir>/src/controllers/$1',
		'^@tree$': '<rootDir>/src/tree',
		'^@tree/(.*)$': '<rootDir>/src/tree/$1',
		'^@utils$': '<rootDir>/src/utils',
		'^@utils/(.*)$': '<rootDir>/src/utils/$1',
	},
	moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
};

module.exports = {
	projects: [
		{
			...shared,
			displayName: 'node',
			testEnvironment: 'node',
			// The build script sits at the root, beside folders of build output and downloads of VS Code.
			modulePathIgnorePatterns: ['<rootDir>/(out|dist|\\.vscode-test|\\.vscode-test-web)/'],
			testMatch: ['<rootDir>/{src,scripts}/**/*.test.{ts,tsx}', '<rootDir>/*.test.ts'],
			testPathIgnorePatterns: [
				...shared.testPathIgnorePatterns,
				'<rootDir>/src/docsReader/webview/',
				'<rootDir>/src/test/browserApis',
			],
			setupFilesAfterEnv: ['<rootDir>/src/test/setupTests.ts'],
		},
		{
			...shared,
			displayName: 'webview',
			testEnvironment: 'jsdom',
			roots: ['<rootDir>/src'],
			testMatch: WEBVIEW_TESTS,
			// The harness build does the same, since `vscode` is not a package that can be installed.
			moduleNameMapper: {
				...shared.moduleNameMapper,
				'^vscode$': '<rootDir>/src/docsReader/webview/harness/vscode.ts',
			},
			setupFilesAfterEnv: ['<rootDir>/src/test/browserApis.ts'],
		},
	],
	verbose: true,
	collectCoverageFrom: [
		'src/**/*.{ts,tsx}',
		'!src/**/*.d.ts',
		'!src/**/*.test.{ts,tsx}',
		'!src/**/*.spec.{ts,tsx}',
		'!tests/**/*',
	],
};
