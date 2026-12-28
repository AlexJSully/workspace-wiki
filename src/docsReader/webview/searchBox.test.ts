import { fullTree } from './harness/fixtures';
import { flattenFiles } from './helpers';
import { SearchBox } from './searchBox';

const ROOT = 'file:///workspace-root';

/** Builds a search field in the page over the fixture's files. */
function setUp() {
	const onChoose = jest.fn();
	const box = new SearchBox(onChoose);
	box.setFiles(flattenFiles(fullTree()));
	document.body.append(box.element);
	const input = box.element.querySelector('input')!;
	const list = box.element.querySelector('ul')!;
	return {
		box,
		input,
		list,
		onChoose,
		type: (text: string) => {
			input.value = text;
			input.dispatchEvent(new Event('input'));
		},
		/** Presses a key; returns whether the browser would still act on it. */
		press: (key: string) => input.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true })),
		selected: () => [...list.children].findIndex((item) => item.getAttribute('aria-selected') === 'true'),
	};
}

describe('SearchBox', () => {
	it('suggests matching pages, then a search of every page', () => {
		const { input, list, type } = setUp();

		type('do');

		const items = [...list.children].map((item) => item.querySelector('.suggestion-title')?.textContent);
		expect(items.slice(0, -1)).toContain('Doc');
		expect(list.lastElementChild?.textContent).toBe('Search all pages for “do”');
		expect(list.hidden).toBe(false);
		expect(input.getAttribute('aria-expanded')).toBe('true');
	});

	it('gives a suggestion no address, since an option holds no link of its own', () => {
		const { list, type } = setUp();

		type('Getting');

		expect(list.querySelector('a')?.hasAttribute('href')).toBe(false);
		expect(list.querySelector('a')?.dataset.uri).toBe(`${ROOT}/getting-started.md`);
	});

	it('closes the list when the field is emptied', () => {
		const { input, list, type } = setUp();
		type('do');

		type('  ');

		expect(list.hidden).toBe(true);
		expect(input.getAttribute('aria-expanded')).toBe('false');
	});

	it('moves through the options with the arrow keys, round either end', () => {
		const { input, list, type, press, selected } = setUp();
		type('Getting');
		const last = list.children.length - 1;

		press('ArrowUp');
		expect(selected()).toBe(last);
		press('ArrowDown');
		expect(selected()).toBe(0);
		press('ArrowDown');
		expect(selected()).toBe(1);

		expect(input.getAttribute('aria-activedescendant')).toBe(list.children[1].id);
	});

	it('scrolls to the option the arrow keys reach', () => {
		const { list, type, press } = setUp();
		type('Getting');
		const scroll = jest.spyOn(list.children[0], 'scrollIntoView');

		press('ArrowDown');

		expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
	});

	it('leaves the arrow keys to the field while the list is closed', () => {
		const { press, input } = setUp();

		expect(press('ArrowDown')).toBe(true);
		expect(input.hasAttribute('aria-activedescendant')).toBe(false);
	});

	it('opens the selected page on Enter', () => {
		const { onChoose, type, press, list } = setUp();
		type('Getting');

		press('ArrowDown');
		press('Enter');

		expect(onChoose.mock.calls).toEqual([[{ kind: 'page', uri: `${ROOT}/getting-started.md` }]]);
		expect(list.hidden).toBe(true);
	});

	test.each([
		{ option: 'no option', presses: [] },
		{ option: 'the last option', presses: ['ArrowUp'] },
	])('searches every page on Enter with $option selected', ({ presses }) => {
		const { onChoose, type, press } = setUp();
		type(' Getting ');

		presses.forEach(press);
		press('Enter');

		expect(onChoose.mock.calls).toEqual([[{ kind: 'search', query: 'Getting' }]]);
	});

	it('ignores Enter in an empty field', () => {
		const { onChoose, press } = setUp();

		press('Enter');

		expect(onChoose).not.toHaveBeenCalled();
	});

	it('closes the list on Escape, and leaves the field on the next one', () => {
		const { box, input, list, type, press } = setUp();
		box.focus();
		type('do');

		press('Escape');
		expect(list.hidden).toBe(true);
		expect(document.activeElement).toBe(input);

		press('Escape');
		expect(document.activeElement).toBe(document.body);
	});

	it('searches every page when the last option is pressed, keeping the focus in the field', () => {
		const { onChoose, type, list } = setUp();
		type('do');
		const press = new MouseEvent('mousedown', { cancelable: true });

		list.lastElementChild?.dispatchEvent(press);

		expect(onChoose.mock.calls).toEqual([[{ kind: 'search', query: 'do' }]]);
		expect(press.defaultPrevented).toBe(true);
		expect(list.hidden).toBe(true);
	});

	it('stays open long enough after losing the focus for a click on a suggestion to land', () => {
		jest.useFakeTimers();
		try {
			const { box, input, list, type } = setUp();
			box.focus();
			type('do');

			input.blur();
			expect(list.hidden).toBe(false);
			jest.runAllTimers();

			expect(list.hidden).toBe(true);
		} finally {
			jest.useRealTimers();
		}
	});

	it('selects the text already in the field when it takes the focus', () => {
		const { box, input } = setUp();
		box.setQuery('scanner');

		box.focus();

		expect(document.activeElement).toBe(input);
		expect(input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)).toBe('scanner');
	});

	test.each([{ shown: true }, { shown: false }])('shows the shortcut hint: $shown', ({ shown }) => {
		const { box } = setUp();

		box.showShortcut(shown);

		expect(box.element.querySelector('kbd')?.hidden).toBe(!shown);
	});
});
