import type { PageData, ReaderInfo, SearchResult } from '@docsReader/protocol';
import { createMockPage } from '../../test/mocks';
import { file, fullTree } from './harness/fixtures';
import { landingView, loadingView, messageView, pageView, resultsView } from './views';

/** Builds a page's article. */
const article = (data: Partial<PageData>, inRepository?: boolean) =>
	pageView(createMockPage(data), fullTree(), inRepository).article;
const byTestId = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);

describe('pageView', () => {
	it("uses the document's own first heading as the title, once", () => {
		const page = article({ content: '# From the document\n\nText', title: 'Guide' });

		expect([...page.querySelectorAll('h1')].map(({ textContent }) => textContent)).toEqual(['From the document']);
		expect(page.querySelector('header h1')).not.toBeNull();
	});

	it('titles a document that opens with something else by its page title', () => {
		const page = article({ content: 'Text\n\n# Later', title: 'Guide' });

		expect(byTestId(page, 'page-title')?.textContent).toBe('Guide');
		expect(page.querySelectorAll('.page-body h1')).toHaveLength(1);
	});

	it('shows the path, and the description when there is one', () => {
		const page = article({ description: 'All about it' });

		expect(byTestId(page, 'page-path')?.textContent).toBe('docs/guide.md');
		expect(page.querySelector('.page-lede')?.textContent).toBe('All about it');
		expect(article({}).querySelector('.page-lede')).toBeNull();
	});

	it('says when only the start of a file is shown', () => {
		const { body } = pageView(createMockPage({ content: 'Text', truncated: true }), fullTree());

		expect(body.firstElementChild?.textContent).toContain('only its beginning is shown');
	});

	test.each([
		{ place: 'workspace', inRepository: false, buttons: ['Open preview', 'Edit source'] },
		{ place: 'repository', inRepository: true, buttons: ['View on GitHub'] },
	])('offers $buttons for a file in a $place', ({ inRepository, buttons }) => {
		const page = article({}, inRepository);

		expect([...page.querySelectorAll('button')].map(({ textContent }) => textContent)).toEqual(buttons);
	});

	it('shows a code file highlighted, never as HTML', () => {
		const page = article({ kind: 'code', language: 'ts', content: 'const a = "<img>";' });

		const code = page.querySelector('pre.code-file > code.language-ts')!;
		expect(code.textContent).toBe('const a = "<img>";');
		expect(code.querySelector('.hljs-keyword')).not.toBeNull();
	});

	it('shows an image named by the page title', () => {
		const image = article({ kind: 'image', title: 'Flow', fileSrc: 'https://files.test/a.png' }).querySelector(
			'img',
		);

		expect(image?.src).toBe('https://files.test/a.png');
		expect(image?.alt).toBe('Flow');
	});

	it('holds back the image of an external page', () => {
		const page = article({ kind: 'image', title: 'Flow', fileSrc: 'a.png', external: true });

		expect(page.querySelector('img')).toBeNull();
		expect(byTestId(page, 'media-placeholder')?.dataset.mediaSrc).toBe('a.png');
	});

	test.each([
		{ inRepository: false, advice: 'Open it to view it in its own editor.' },
		{ inRepository: true, advice: 'View it on GitHub instead.' },
	])('says where else a binary file can be seen (repository: $inRepository)', ({ inRepository, advice }) => {
		expect(byTestId(article({ kind: 'binary' }, inRepository), 'binary-note')?.textContent).toContain(advice);
	});
});

describe('landingView', () => {
	test.each([
		{ place: 'workspace', external: undefined },
		{ place: 'folder', external: { id: 'a', repository: false } },
		{ place: 'repository', external: { id: 'a', repository: true } },
	] as { place: string; external: ReaderInfo['external'] }[])(
		'counts the pages in this $place',
		({ place, external }) => {
			const landing = landingView('Atlas', fullTree(), external);

			expect(landing.querySelector('h1')?.textContent).toBe('Atlas');
			expect(landing.querySelector('.page-lede')?.textContent).toBe(`10 pages in this ${place}.`);
		},
	);

	it('links each section to its first page, with its description, size, or path', () => {
		const landing = landingView('Atlas', fullTree());

		const entries = [...landing.querySelectorAll('li')].map((item) => [
			item.querySelector('a')?.textContent,
			item.querySelector('a')?.dataset.uri,
			item.querySelector('.landing-detail')?.textContent,
		]);
		expect(entries).toEqual([
			['README', 'file:///workspace-root/README.md', 'README.md'],
			['Getting Started', 'file:///workspace-root/getting-started.md', 'Install and first run'],
			['Docs', 'file:///workspace-root/docs/api.html', '3 pages'],
			['Src', 'file:///workspace-root/src/data.xlsx', '5 pages'],
		]);
	});

	it('lists a folder without pages, leading nowhere', () => {
		const empty = { ...file('empty', 'Empty'), type: 'folder' as const, children: [] };

		const link = landingView('Atlas', [empty]).querySelector('a');

		expect(link?.textContent).toBe('Empty');
		expect(link?.dataset.uri).toBeUndefined();
	});

	test.each([
		{ source: 'the workspace', external: undefined, advice: 'Add Markdown files' },
		{ source: 'another folder', external: { id: 'a', repository: false }, advice: 'decide which files are shown' },
	])('says what to change when $source has no documents', ({ external, advice }) => {
		const landing = landingView('Atlas', [], external);

		expect(landing.textContent).toContain(advice);
		expect(landing.querySelector('ul')).toBeNull();
	});
});

describe('resultsView', () => {
	const result: SearchResult = {
		uri: 'file:///a.md',
		title: 'A',
		path: 'a.md',
		snippet: 'The <b>scanner</b> scans',
		ranges: [
			[7, 14],
			[19, 23],
		],
	};

	it('marks each matched term, and shows the text around it as text', () => {
		const snippet = resultsView('scan', [result]).querySelector('.result-snippet')!;

		expect([...snippet.querySelectorAll('mark')].map(({ textContent }) => textContent)).toEqual([
			'scanner',
			'scan',
		]);
		expect(snippet.textContent).toBe(result.snippet);
		expect(snippet.querySelector('b')).toBeNull();
	});

	test.each([
		{ count: 0, summary: 'No pages match. Try fewer or different words.' },
		{ count: 1, summary: '1 page matches.' },
		{ count: 2, summary: '2 pages match.' },
	])('sums up $count results as "$summary"', ({ count, summary }) => {
		const view = resultsView('scan', Array<SearchResult>(count).fill(result));

		expect(view.querySelector('.page-lede')?.textContent).toBe(summary);
		expect(view.querySelectorAll('.result')).toHaveLength(count);
	});

	it('says how many pages were searched by title and path only', () => {
		expect(byTestId(resultsView('scan', [result], 1), 'search-unread')?.textContent).toBe(
			'1 page could be searched by title and path only.',
		);
		expect(byTestId(resultsView('scan', [result]), 'search-unread')).toBeNull();
	});
});

describe('messageView', () => {
	it('shows the title as the heading, and the detail as text', () => {
		const view = messageView('Not shown', 'No <b>file</b>');

		expect(view.querySelector('h1')?.textContent).toBe('Not shown');
		expect(view.querySelector('.page-lede')?.textContent).toBe('No <b>file</b>');
	});
});

describe('loadingView', () => {
	it('shows what is loading as text', () => {
		expect(loadingView('Searching for “<b>”…').textContent).toBe('Searching for “<b>”…');
	});
});
