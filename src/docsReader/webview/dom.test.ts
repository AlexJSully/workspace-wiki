import { setWindowFocus } from '../../test/browserApis';
import { el, moveFocus, pageCount, pageLink } from './dom';

describe('el', () => {
	it('sets the class and text it is given', () => {
		expect(el('p', 'note', 'Hello').outerHTML).toBe('<p class="note">Hello</p>');
	});

	it('adds no class attribute when it is given none', () => {
		expect(el('p').outerHTML).toBe('<p></p>');
	});

	it('inserts text as text, never as HTML', () => {
		expect(el('p', undefined, '<b>x</b>').children).toHaveLength(0);
	});
});

describe('pageLink', () => {
	it('carries the page for the click handler and for the right-click menu', () => {
		const link = pageLink('nav-link', 'file:///a.md', 'A');

		expect(link.dataset.uri).toBe('file:///a.md');
		expect(JSON.parse(link.dataset.vscodeContext ?? '')).toMatchObject({
			webviewSection: 'doc',
			uri: 'file:///a.md',
		});
	});
});

describe('moveFocus', () => {
	test.each([
		{ target: 'a heading', html: '<h1>Title</h1>', tabindex: '-1' },
		{ target: 'a link without an address', html: '<a>Shape</a>', tabindex: '-1' },
		{ target: 'a button', html: '<button>Go</button>', tabindex: null },
		{ target: 'a link', html: '<a href="#x">Go</a>', tabindex: null },
		{ target: 'an element that is already a Tab stop', html: '<pre tabindex="0">x</pre>', tabindex: '0' },
	])('focuses $target, making it focusable only where needed', ({ html, tabindex }) => {
		document.body.innerHTML = html;
		const element = document.body.firstElementChild as HTMLElement;

		moveFocus(element);

		expect(document.activeElement).toBe(element);
		expect(element.getAttribute('tabindex')).toBe(tabindex);
	});

	it('does not scroll to the element', () => {
		document.body.innerHTML = '<button>Go</button>';
		const button = document.body.firstElementChild as HTMLElement;
		const focus = jest.spyOn(button, 'focus');

		moveFocus(button);

		expect(focus).toHaveBeenCalledWith({ preventScroll: true });
	});

	it('leaves the focus alone while the reader is typing in an editor', () => {
		document.body.innerHTML = '<h1>Title</h1>';
		const heading = document.body.firstElementChild as HTMLElement;
		setWindowFocus(false);

		moveFocus(heading);

		expect(document.activeElement).toBe(document.body);
		expect(heading.hasAttribute('tabindex')).toBe(false);
	});
});

describe('pageCount', () => {
	test.each([
		{ count: 0, expected: '0 pages' },
		{ count: 1, expected: '1 page' },
		{ count: 2, expected: '2 pages' },
	])('writes $count as "$expected"', ({ count, expected }) => {
		expect(pageCount(count)).toBe(expected);
	});
});
