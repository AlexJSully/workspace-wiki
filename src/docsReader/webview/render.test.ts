import type { PageData } from '@docsReader/protocol';
import { createMockPage } from '../../test/mocks';
import { highlightCode, renderDocument, sanitize } from './render';

/** Renders a page into an element, so a test can query it. */
function render(content: string, data: Partial<PageData> = {}): HTMLElement {
	const body = document.createElement('div');
	body.append(renderDocument(createMockPage({ content, ...data })));
	return body;
}

/** Sanitizes HTML and writes the result out again. */
function cleaned(html: string, external = false): string {
	const holder = document.createElement('div');
	holder.append(sanitize(html, external));
	return holder.innerHTML;
}

describe('highlightCode', () => {
	it('marks up the parts of a known language', () => {
		expect(highlightCode('const a = 1;', 'ts')).toContain('<span class="hljs-keyword">const</span>');
	});

	test.each([
		{ hint: 'no language', language: undefined },
		{ hint: 'an unknown language', language: 'not-a-language' },
		{ hint: 'a known language', language: 'html' },
	])('escapes the source given $hint', ({ language }) => {
		const holder = document.createElement('div');

		holder.innerHTML = highlightCode('<img src=x onerror="a()"> & \'b\'', language);

		expect(holder.querySelector('img')).toBeNull();
		expect(holder.textContent).toBe('<img src=x onerror="a()"> & \'b\'');
	});
});

describe('sanitize', () => {
	test.each([
		{ threat: 'a script', html: '<p>a</p><script>x()</script>', expected: '<p>a</p>' },
		{ threat: 'an event handler', html: '<p onclick="x()">a</p>', expected: '<p>a</p>' },
		{ threat: 'a script link', html: '<a href="javascript:x()">a</a>', expected: '<a>a</a>' },
		{ threat: 'a stylesheet', html: '<p>a</p><style>p{}</style>', expected: '<p>a</p>' },
		{ threat: 'a frame', html: '<p>a</p><iframe src="b"></iframe>', expected: '<p>a</p>' },
		{ threat: 'a form', html: '<form action="b">a</form>', expected: 'a' },
		{ threat: "the Docs Reader's own click data", html: '<p data-uri="file:///etc">a</p>', expected: '<p>a</p>' },
	])('removes $threat', ({ html, expected }) => {
		expect(cleaned(html)).toBe(expected);
	});

	test.each([
		{ item: 'an inline style', html: '<p style="position:fixed">a</p>', external: '<p>a</p>' },
		{ item: 'a set of sources', html: '<img srcset="a.png 2x">', external: '<img>' },
		{ item: 'an open dialog', html: '<dialog open="">a</dialog>', external: 'a' },
	])('removes $item from an external page only', ({ html, external }) => {
		expect(cleaned(html)).toBe(html);
		expect(cleaned(html, true)).toBe(external);
	});

	it('keeps the column alignment of an external table', () => {
		const html = '<table><tbody><tr><td style="text-align:right">1</td></tr></tbody></table>';

		expect(cleaned(html, true)).toBe(html);
	});

	it('moves the source of an external image where the browser does not load it', () => {
		expect(cleaned('<img src="a.png">', true)).toBe('<img data-src="a.png">');
	});
});

describe('renderDocument', () => {
	it('renders Markdown with tables, strikethrough, and bare addresses as links', () => {
		const body = render('| a |\n| --- |\n| ~~b~~ |\n\nhttps://example.com');

		expect(body.querySelector('.table-scroll > table s')?.textContent).toBe('b');
		expect(body.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
	});

	it('takes the content of an HTML page as it is', () => {
		expect(render('<p># Not a heading</p>', { kind: 'html' }).innerHTML).toBe('<p># Not a heading</p>');
	});

	test.each([
		{ fence: '```mermaid\na-->b\n```', selector: 'pre.mermaid', text: 'a-->b\n' },
		{ fence: '```Mermaid title\na-->b\n```', selector: 'pre.mermaid', text: 'a-->b\n' },
		{ fence: '```ts\nlet a;\n```', selector: 'pre.code-block > code.language-ts', text: 'let a;\n' },
		{ fence: '```\nplain\n```', selector: 'pre.code-block > code.hljs', text: 'plain\n' },
	])('renders the fence $fence as $selector', ({ fence, selector, text }) => {
		expect(render(fence).querySelector(selector)?.textContent).toBe(text);
	});

	it('gives every heading an id, keeping one the document wrote and telling repeats apart', () => {
		const body = render('# Setup\n\n## Setup\n\n<h2 id="own">Setup</h2>');

		const ids = [...body.querySelectorAll('h1, h2')].map(({ id }) => id);
		expect(ids).toEqual(['setup', 'setup-1', 'own']);
	});

	it('loads images from the workspace, by the page folder or the workspace root', () => {
		const body = render('![a](img/a.png) ![b](/b.png)\n\n<img srcset="c.png 1x, /d.png 2x">');

		const images = [...body.querySelectorAll('img')];
		expect(images[0].getAttribute('src')).toBe('https://files.test/docs/img/a.png');
		expect(images[1].getAttribute('src')).toBe('https://files.test/b.png');
		expect(images[2].getAttribute('srcset')).toBe('https://files.test/docs/c.png 1x, https://files.test/d.png 2x');
	});

	describe('links', () => {
		test.each([
			{ href: '#install', kind: 'anchor', context: undefined },
			{ href: 'https://example.com/a', kind: 'external', context: { href: 'https://example.com/a' } },
			{
				href: 'setup.md',
				kind: 'internal',
				context: { href: 'setup.md', fromUri: 'file:///workspace-root/docs/guide.md' },
			},
		])('tags $href as $kind, with what its right-click menu needs', ({ href, kind, context }) => {
			const link = render(`<a href="${href}" target="_blank">a</a>`).querySelector('a')!;

			expect(link.dataset.linkKind).toBe(kind);
			expect(link.getAttribute('href')).toBe(href);
			expect(link.hasAttribute('target')).toBe(false);
			if (context) {
				expect(JSON.parse(link.dataset.vscodeContext ?? '')).toMatchObject(context);
			} else {
				expect(link.dataset.vscodeContext).toBeUndefined();
			}
		});

		it('shows where an external link leads, unless the author gave it a title', () => {
			const body = render('[a](https://example.com/a) [b](https://example.com/b "Mine")');

			expect([...body.querySelectorAll('a')].map(({ title }) => title)).toEqual([
				'https://example.com/a',
				'Mine',
			]);
		});

		test.each([
			{ href: 'https://\u0430pple.com/', title: 'https://xn--pple-43d.com/' },
			{ href: 'setup.md', title: 'setup.md' },
		])('gives the link to $href on an external page no live address, and shows the real one', ({ href, title }) => {
			const link = render(`<a href="${href}" title="Safe">a</a>`, { external: true }).querySelector('a')!;

			expect(link.getAttribute('href')).toBe('#');
			expect(link.dataset.href).toBe(href);
			expect(link.title).toBe(title);
		});

		it('leaves a jump within an external page live', () => {
			const link = render('[a](#install)', { external: true }).querySelector('a')!;

			expect(link.getAttribute('href')).toBe('#install');
		});
	});

	it('puts placeholders in place of every image, video, and sound of an external page', () => {
		const body = render(
			'<img src="a.png" alt="A" width="9"><video src="b.mp4"></video><audio src="c.mp3"></audio>',
			{
				external: true,
			},
		);

		expect(body.querySelector('img, video, audio')).toBeNull();
		const placeholders = [...body.querySelectorAll<HTMLElement>('.media-placeholder')];
		expect(placeholders.map(({ textContent }) => textContent)).toEqual(['Image: A', 'Video', 'Audio']);
		expect(placeholders[0].dataset).toMatchObject({ mediaSrc: 'a.png', alt: 'A', width: '9' });
	});
});
