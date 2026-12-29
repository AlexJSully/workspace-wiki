import { type SearchDoc, buildSnippet, findRanges, searchDocs, toLowerCase, toPlainText } from './searchDocs';

const doc = (title: string, text: string, path = `${title.toLowerCase()}.md`): SearchDoc => ({
	uri: `file:///workspace-root/${path}`,
	title,
	path,
	text,
});

describe('searchDocs', () => {
	const docs = [
		doc('Setup', 'Install the scanner with npm. The scanner scans.'),
		doc('Scanner', 'How discovery works.'),
		doc('Renderer', 'Draws pages. Mentions scanner once.'),
		doc('Unrelated', 'Nothing to see.', 'misc/scanner-notes.md'),
	];

	test.each([
		{ description: 'a blank query', query: '   ', expected: [] },
		{ description: 'no match', query: 'zebra', expected: [] },
		{
			description: 'a title hit before body hits',
			query: 'scanner',
			expected: ['Scanner', 'Unrelated', 'Setup', 'Renderer'],
		},
		{ description: 'any case', query: 'SCANNER', expected: ['Scanner', 'Unrelated', 'Setup', 'Renderer'] },
		{ description: 'every term', query: 'scanner npm', expected: ['Setup'] },
		{ description: 'a path hit', query: 'misc', expected: ['Unrelated'] },
	])('ranks $description', ({ query, expected }) => {
		expect(searchDocs(docs, query).map((result) => result.title)).toEqual(expected);
	});

	it('finds and marks a term in any case, and shows the text as written', () => {
		const [result] = searchDocs([doc('Setup', 'Install the SCANNER.')], 'scanner');

		expect(result.snippet).toBe('Install the SCANNER.');
		expect(result.ranges).toEqual([[12, 19]]);
	});

	test.each([
		{
			query: 'gateway',
			marked: 'gateway',
		},
		{
			query: 'istanbul',
			marked: 'İstanbul',
		},
		{
			query: 'İSTANBUL',
			marked: 'İstanbul',
		},
	])('marks "$marked" for "$query" in a text whose lower case is longer', ({ query, marked }) => {
		const [result] = searchDocs([doc('Page', 'İİİ İstanbul, the gateway')], query);

		expect(result.ranges.map(([start, end]) => result.snippet.slice(start, end))).toEqual([marked]);
	});

	test.each([
		{
			query: 'c++',
			text: 'Not c, cc or ccc, but C++ itself',
			marked: 'C++',
		},
		{
			query: 'a.b',
			text: 'Not axb, but a.b itself',
			marked: 'a.b',
		},
		{
			query: '(x',
			text: 'Not x, but f(x) itself',
			marked: '(x',
		},
		{
			query: '[i]\\d',
			text: 'Not i1, but [i]\\d itself',
			marked: '[i]\\d',
		},
	])('takes the characters of "$query" as written', ({ query, text, marked }) => {
		const [result] = searchDocs([doc('Page', text)], query);

		expect(result.ranges.map(([start, end]) => result.snippet.slice(start, end))).toEqual([marked]);
	});

	test.each([
		{
			query: 'οδοσ',
			text: 'Η οδος',
			marked: 'οδος',
		},
		{
			query: 'οδος',
			text: 'Η ΟΔΟΣΑ',
			marked: 'ΟΔΟΣ',
		},
	])('finds and marks "$marked" for "$query", whichever form of sigma each has', ({ query, text, marked }) => {
		const [result] = searchDocs([doc('Page', text)], query);

		expect(result.ranges.map(([start, end]) => result.snippet.slice(start, end))).toEqual([marked]);
	});

	it('counts at most ten matches in each text, from its start', () => {
		const many = doc('Many', 'scan '.repeat(30));
		const ten = doc('A Ten', 'scan '.repeat(10));

		const results = searchDocs([many, ten], 'scan');

		// Equal scores sort by title.
		expect(results.map((result) => result.title)).toEqual(['A Ten', 'Many']);
	});

	it('returns at most the limit', () => {
		expect(searchDocs(docs, 'scanner', 2)).toHaveLength(2);
	});

	it('marks every term in the snippet', () => {
		const [result] = searchDocs([doc('Setup', 'Install the scanner with npm.')], 'scanner npm');

		expect(result.snippet).toBe('Install the scanner with npm.');
		expect(result.ranges.map(([start, end]) => result.snippet.slice(start, end))).toEqual(['scanner', 'npm']);
	});
});

describe('toLowerCase', () => {
	test.each([
		{
			input: 'Use NPM.',
			expected: 'use npm.',
		},
		{
			input: 'İZMİR',
			expected: 'izmir',
		},
		{
			input: 'ÉCOLE',
			expected: 'école',
		},
	])('lowercases $input without changing its length', ({ input, expected }) => {
		const lower = toLowerCase(input);

		expect(lower).toBe(expected);
		expect(lower).toHaveLength(input.length);
	});
});

describe('buildSnippet', () => {
	it('starts on a word boundary near a late match and marks the cuts', () => {
		// The 60-character lead before `target` falls inside a word: `ab` shifts every word by two.
		const text = `ab${'lorem ipsum '.repeat(20)}target ${'tail '.repeat(80)}`;

		const snippet = buildSnippet(text, ['target']);

		expect(snippet.startsWith('…ipsum ')).toBe(true);
		expect(snippet.endsWith('…')).toBe(true);
		expect(snippet).toContain('target');
	});

	it('keeps a match after many letters whose lower case is longer in view', () => {
		const text = `${'İ'.repeat(400)} target ${'tail '.repeat(80)}`;

		expect(buildSnippet(text, ['target'])).toContain('target');
	});

	it('opens at the start of the text when no term occurs in it', () => {
		expect(buildSnippet('Short text.', ['title-only'])).toBe('Short text.');
	});

	it('collapses whitespace', () => {
		expect(buildSnippet('a\n\n\tb', ['b'])).toBe('a b');
	});
});

describe('findRanges', () => {
	test.each([
		{
			description: 'separate terms',
			text: 'one two one',
			terms: ['one'],
			expected: [
				[0, 3],
				[8, 11],
			],
		},
		{ description: 'overlapping terms merged', text: 'scanner', terms: ['scan', 'canner'], expected: [[0, 7]] },
		{ description: 'no match', text: 'abc', terms: ['z'], expected: [] },
	])('finds $description', ({ text, terms, expected }) => {
		expect(findRanges(text, terms)).toEqual(expected);
	});
});

describe('toPlainText', () => {
	test.each([
		{ description: 'heading marks', input: '## Title', expected: 'Title' },
		{ description: 'link targets', input: 'see [the guide](guide.md)', expected: 'see the guide' },
		{ description: 'images', input: '![alt text](a.png)', expected: 'alt text' },
		{ description: 'emphasis and code marks', input: '**bold** `code` _it_', expected: 'bold code it' },
		{ description: 'tags and comments', input: '<p>Hi<!-- note --></p>', expected: ' Hi  ' },
		{ description: 'script bodies', input: 'a<script>evil()</script>b', expected: 'a b' },
		{
			description: 'style bodies after an unclosed script',
			input: 'a<script <STYLE>x{}</style>b',
			expected: 'a<script  b',
		},
		{ description: 'a link target holding parentheses', input: '[a](b_(c)) d', expected: 'a d' },
	])('removes $description', ({ input, expected }) => {
		expect(toPlainText(input)).toBe(expected);
	});

	test.each(['<!--', '<script', '<style>', '<', '<a ', '[', '[a](', '![', '[a](()'])(
		'reads 200 KB of an unfinished %s without stalling the extension host',
		(unfinished) => {
			const text = unfinished.repeat(200_000 / unfinished.length);

			const started = performance.now();
			toPlainText(text);

			// A step that rescans the rest of the text from each match takes seconds here.
			expect(performance.now() - started).toBeLessThan(250);
		},
	);
});
