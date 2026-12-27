import { formatRepository, isRepositoryName, parseRepository } from './repositorySpec';

describe('parseRepository', () => {
	test.each([
		'acme/docs',
		' acme/docs ',
		'acme/docs/',
		'acme/docs.git',
		'https://github.com/acme/docs',
		'https://github.com/acme/docs/',
		'https://github.com/acme/docs.git',
		'http://github.com/acme/docs?tab=readme#install',
		'https://www.github.com/acme/docs',
		'github.com/acme/docs',
		'git@github.com:acme/docs.git',
	])('reads %j as the whole repository', (input) => {
		expect(parseRepository(input)).toEqual({ owner: 'acme', name: 'docs' });
	});

	test.each(['acme/docs@v2/packages/core', 'https://github.com/acme/docs/tree/v2/packages/core'])(
		'reads %j as a folder of a branch',
		(input) => {
			expect(parseRepository(input)).toEqual({ owner: 'acme', name: 'docs', ref: 'v2', path: 'packages/core' });
		},
	);

	test.each([
		{ input: 'acme/docs@main', expected: { owner: 'acme', name: 'docs', ref: 'main' } },
		{ input: 'https://github.com/acme/docs/tree/main', expected: { owner: 'acme', name: 'docs', ref: 'main' } },
		{ input: 'acme/docs/packages/core', expected: { owner: 'acme', name: 'docs', path: 'packages/core' } },
		{ input: 'acme/docs/packages/@acme/ui', expected: { owner: 'acme', name: 'docs', path: 'packages/@acme/ui' } },
		{
			input: 'https://github.com/acme/docs/tree/release%2F1.0/My%20Docs',
			expected: { owner: 'acme', name: 'docs', ref: 'release', path: '1.0/My Docs' },
		},
	])('reads $input', ({ input, expected }) => {
		expect(parseRepository(input)).toEqual(expected);
	});

	test.each([
		{ description: 'nothing', input: '' },
		{ description: 'one name', input: 'acme' },
		{ description: 'another host', input: 'https://gitlab.com/acme/docs' },
		{ description: 'a host that only starts like GitHub', input: 'https://github.com.evil.example/acme/docs' },
		{ description: 'another port', input: 'https://github.com:8443/acme/docs' },
		{ description: 'another scheme', input: 'ftp://github.com/acme/docs' },
		{ description: 'a parent folder', input: 'acme/docs/../../users' },
		{ description: 'a parent folder in a branch', input: 'acme/docs@main/../x' },
		{ description: 'an encoded parent folder', input: 'https://github.com/acme/docs/tree/main/%2e%2e/x' },
		{ description: 'a repository named ..', input: 'acme/..' },
		{ description: 'a repository with a query', input: 'acme/docs?x=1' },
		{ description: 'an empty folder name', input: 'acme/docs//x' },
		{ description: 'an empty branch', input: 'acme/docs@' },
		{ description: 'a control character', input: 'acme/docs/a\u0000b' },
		{ description: 'broken percent-encoding', input: 'https://github.com/acme/docs/tree/%zz' },
		{ description: 'an issue', input: 'https://github.com/acme/docs/issues/1' },
		{ description: 'a single file', input: 'https://github.com/acme/docs/blob/main/README.md' },
	])('refuses $description', ({ input }) => {
		expect(() => parseRepository(input)).toThrow();
	});

	it('refuses an address holding a token without repeating it', () => {
		const parse = () => parseRepository('https://user:ghp_secret@github.com/acme/docs');

		expect(parse).toThrow('Remove the user name or token');
		expect(parse).not.toThrow('ghp_secret');
	});
});

describe('formatRepository', () => {
	test.each(['acme/docs', 'acme/docs@main', 'acme/docs/packages/core', 'acme/docs@v2/packages/core'])(
		'writes %j back as it was read',
		(text) => {
			expect(formatRepository(parseRepository(text))).toBe(text);
		},
	);
});

describe('isRepositoryName', () => {
	test.each([
		{ fullName: 'acme/docs', expected: true },
		{ fullName: 'octo_corp/.github', expected: true },
		{ fullName: 'acme', expected: false },
		{ fullName: 'acme/..', expected: false },
		{ fullName: 'acme/docs/x', expected: false },
	])('reports $expected for $fullName', ({ fullName, expected }) => {
		expect(isRepositoryName(fullName)).toBe(expected);
	});
});
