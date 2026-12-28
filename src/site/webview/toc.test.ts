import { intersect, setMedia } from '../../test/browserApis';
import { Toc } from './toc';

const NARROW = '(max-width: 1100px)';

/** Builds the page's columns, with an outline beside a scrolling page. */
function setUp(html: string) {
	const row = document.createElement('div');
	const main = document.createElement('main');
	const aside = document.createElement('aside');
	main.innerHTML = html;
	row.append(main, aside);
	document.body.append(row);
	return { row, main, aside, toc: new Toc(aside, main) };
}

const HEADINGS =
	'<h1 id="title">Title</h1><h2 id="one">One</h2><h3 id="two">Two</h3><h4 id="deep">Deep</h4><h2 id="three">Three</h2>';

const texts = (aside: HTMLElement) => [...aside.querySelectorAll('.toc-link')].map((link) => link.textContent);
const current = (aside: HTMLElement) =>
	[...aside.querySelectorAll('[aria-current="location"]')].map((link) => link.textContent);

describe('Toc', () => {
	it('lists the second- and third-level headings, each linking to its id', () => {
		const { main, aside, toc } = setUp(HEADINGS);

		toc.render(main);

		expect(aside.hidden).toBe(false);
		expect(texts(aside)).toEqual(['One', 'Two', 'Three']);
		expect(aside.querySelector('.toc-sub a')?.getAttribute('href')).toBe('#two');
	});

	it('gives a page with fewer than two headings no outline, dropping the one before it', () => {
		const { main, aside, toc } = setUp(HEADINGS);
		toc.render(main);
		main.innerHTML = '<h2 id="only">Only</h2>';

		toc.render(main);

		expect(aside.hidden).toBe(true);
		expect(aside.childElementCount).toBe(0);
	});

	it('marks the first heading in view, and keeps the last one marked when none is', () => {
		const { main, aside, toc } = setUp(HEADINGS);
		toc.render(main);
		const heading = (id: string) => main.querySelector(`#${id}`)!;

		intersect([
			[heading('three'), true],
			[heading('two'), true],
		]);
		expect(current(aside)).toEqual(['Two']);

		intersect([[heading('two'), false]]);
		expect(current(aside)).toEqual(['Three']);

		intersect([[heading('three'), false]]);
		expect(current(aside)).toEqual(['Three']);
	});

	it('stops watching the headings of the page before', () => {
		const { main, aside, toc } = setUp(HEADINGS);
		toc.render(main);
		const old = main.querySelector('#one')!;
		const link = aside.querySelector('.toc-link')!;

		toc.clear();
		intersect([[old, true]]);

		expect(link.hasAttribute('aria-current')).toBe(false);
	});

	it('sits after the page and open when wide, and before it and closed when narrow', () => {
		const { row, main, aside, toc } = setUp(HEADINGS);
		toc.render(main);
		expect([...row.children]).toEqual([main, aside]);
		expect(aside.querySelector('details')?.open).toBe(true);

		setMedia(NARROW, true);

		expect([...row.children]).toEqual([aside, main]);
		expect(aside.querySelector('details')?.open).toBe(false);
	});

	it('keeps the focus on the outline when it moves', () => {
		const { main, aside, toc } = setUp(HEADINGS);
		toc.render(main);
		aside.querySelector<HTMLElement>('.toc-link')?.focus();

		setMedia(NARROW, true);

		expect(document.activeElement).toBe(aside.querySelector('summary'));
	});

	test.each([
		{ width: 'narrow', narrow: true, open: false },
		{ width: 'wide', narrow: false, open: true },
	])('leaves the outline open=$open after a link is followed in a $width window', ({ narrow, open }) => {
		setMedia(NARROW, narrow);
		const { main, aside, toc } = setUp(HEADINGS);
		toc.render(main);
		const details = aside.querySelector('details')!;
		details.open = true;

		aside.querySelector<HTMLElement>('.toc-link')?.click();

		expect(details.open).toBe(open);
	});
});
