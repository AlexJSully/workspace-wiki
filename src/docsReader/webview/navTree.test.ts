import type { ReaderNode } from '@docsReader/protocol';
import { place } from '../../test/browserApis';
import { fullTree } from './harness/fixtures';
import { NavTree, breadcrumbs } from './navTree';

const ROOT = 'file:///workspace-root';
const DOCS = `${ROOT}/docs`;
const API = `${ROOT}/docs/api.html`;
const README = `${ROOT}/README.md`;

/** Builds a navigation tree in the page. */
function setUp(expanded: string[] = [], tree: ReaderNode[] = fullTree()) {
	const element = document.createElement('nav');
	document.body.append(element);
	const onExpandedChange = jest.fn();
	const nav = new NavTree(element, new Set(expanded), onExpandedChange);
	nav.update(tree, true);
	return { element, nav, onExpandedChange };
}

const folder = (element: HTMLElement, uri: string) =>
	element.querySelector<HTMLButtonElement>(`[data-folder="${uri}"]`)!;
const link = (element: HTMLElement, uri: string) => element.querySelector<HTMLAnchorElement>(`[data-uri="${uri}"]`)!;
const isOpen = (element: HTMLElement, uri: string) => {
	const button = folder(element, uri);
	const shown = !(button.nextElementSibling as HTMLElement).hidden;
	expect(button.getAttribute('aria-expanded')).toBe(String(shown));
	return shown;
};
const current = (element: HTMLElement) =>
	[...element.querySelectorAll<HTMLElement>('[aria-current="page"]')].map((entry) => entry.dataset.uri);

describe('NavTree', () => {
	it('lists folders and pages in the order given, with descriptions as tooltips', () => {
		const { element } = setUp();

		const top = [...element.querySelectorAll('.nav-list:not(.nav-group) > li > :first-child')];
		expect(top.map((entry) => entry.textContent)).toEqual(['README', 'Getting Started', 'Docs', 'Src']);
		expect(link(element, `${ROOT}/getting-started.md`).title).toBe('Install and first run');
		expect(link(element, README).title).toBe('README.md');
	});

	it('opens the folders above the current page, and saves that once', () => {
		const { element, nav, onExpandedChange } = setUp();
		expect(isOpen(element, DOCS)).toBe(false);

		nav.setActive(API);

		expect(isOpen(element, DOCS)).toBe(true);
		expect(current(element)).toEqual([API]);
		expect(onExpandedChange).toHaveBeenCalledTimes(1);
	});

	it('moves the mark, and removes it when no page is shown', () => {
		const { element, nav } = setUp([DOCS]);
		nav.setActive(API);

		nav.setActive(README);
		expect(current(element)).toEqual([README]);

		nav.setActive(undefined);
		expect(current(element)).toEqual([]);
	});

	it('closes an open folder and opens a closed one', () => {
		const { element, nav } = setUp([DOCS]);

		nav.toggle(DOCS);
		expect(isOpen(element, DOCS)).toBe(false);
		expect([...nav.expanded]).toEqual([]);

		nav.toggle(DOCS);
		expect(isOpen(element, DOCS)).toBe(true);
		expect([...nav.expanded]).toEqual([DOCS]);
	});

	test.each([
		{ where: 'above', box: { top: -30, bottom: -10 }, scrollTop: 70 },
		{ where: 'below', box: { top: 220, bottom: 240 }, scrollTop: 140 },
		{ where: 'inside', box: { top: 50, bottom: 70 }, scrollTop: 100 },
	])('scrolls only as far as needed to a page $where the view', ({ box, scrollTop }) => {
		const { element, nav } = setUp();
		place(element, { top: 0, bottom: 200 });
		place(link(element, README), box);
		element.scrollTop = 100;

		nav.setActive(README);

		expect(element.scrollTop).toBe(scrollTop);
	});

	test.each([
		{ state: 'more to come', tree: fullTree(), complete: false, note: 'Loading pages…' },
		{ state: 'no documents', tree: [], complete: true, note: 'No documents found.' },
		{ state: 'the whole tree', tree: fullTree(), complete: true, note: undefined },
	])('says so when there is $state', ({ tree, complete, note }) => {
		const { element, nav } = setUp();

		nav.update(tree, complete);

		expect(element.querySelector('.nav-empty')?.textContent).toBe(note);
	});

	describe('when the tree is refreshed', () => {
		test.each([
			{ entry: 'page', find: (element: HTMLElement) => link(element, README) },
			{ entry: 'folder', find: (element: HTMLElement) => folder(element, DOCS) },
		])('keeps the focus on the same $entry', ({ find }) => {
			const { element, nav } = setUp();
			const before = find(element);
			before.focus();

			nav.update(fullTree(), true);

			expect(document.activeElement).toBe(find(element));
			expect(document.activeElement).not.toBe(before);
		});

		it('keeps the mark without reopening a folder the reader closed', () => {
			const { element, nav } = setUp();
			nav.setActive(API);
			nav.toggle(DOCS);

			nav.update(fullTree(), true);

			expect(current(element)).toEqual([API]);
			expect(isOpen(element, DOCS)).toBe(false);
		});

		it('marks and shows the current page once the tree reaches it', () => {
			const { element, nav } = setUp([], []);
			nav.setActive(API);
			expect(current(element)).toEqual([]);

			nav.update(fullTree(), true);

			expect(current(element)).toEqual([API]);
			expect(isOpen(element, DOCS)).toBe(true);
		});

		it('keeps the entries in view still when more arrive above them', () => {
			const { element, nav } = setUp();
			place(element, { top: 0, bottom: 200 });
			place(link(element, README), { top: 40, bottom: 60 });
			element.scrollTop = 10;
			// Every entry built from here on is 100 pixels lower than the old ones were.
			jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 140, 0, 20));

			nav.update(fullTree(), true);

			expect(element.scrollTop).toBe(110);
		});
	});
});

describe('breadcrumbs', () => {
	it('leads from Home through the folders to the page, which it marks', () => {
		const trail = breadcrumbs(fullTree(), API);

		expect([...trail.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['Home', 'Docs', 'API']);
		expect(trail.querySelector('[data-home]')?.textContent).toBe('Home');
		expect(trail.querySelector('[aria-current="page"]')?.textContent).toBe('API');
	});

	it('shows Home alone for a page the tree does not hold', () => {
		expect(breadcrumbs(fullTree(), 'file:///elsewhere.md').querySelectorAll('li')).toHaveLength(1);
	});
});
