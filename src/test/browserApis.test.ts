import {
	eventually,
	intersect,
	liveObjectUrls,
	notifyResize,
	place,
	resetBrowser,
	resize,
	setMedia,
	setWindowFocus,
} from './browserApis';

/** Adds an empty element to the page. */
function add(): HTMLElement {
	const element = document.createElement('div');
	document.body.append(element);
	return element;
}

describe('the ResizeObserver stand-in', () => {
	it('reports an element given a size, until it is unobserved or the observer disconnects', () => {
		const [first, second] = [add(), add()];
		const seen: Element[] = [];
		const observer = new ResizeObserver((entries) => entries.forEach(({ target }) => seen.push(target)));
		observer.observe(first);
		observer.observe(second);

		resize(first, { scrollWidth: 20, clientWidth: 10 });
		observer.unobserve(first);
		notifyResize(first);
		notifyResize(second);
		observer.disconnect();
		notifyResize(second);

		expect(seen).toEqual([first, second]);
		expect([first.scrollWidth, first.clientWidth]).toEqual([20, 10]);
	});
});

describe('the IntersectionObserver stand-in', () => {
	it('reports only the elements it watches, all in one call', () => {
		const [first, second, other] = [add(), add(), add()];
		const callback = jest.fn();
		const observer = new IntersectionObserver(callback);
		observer.observe(first);
		observer.observe(second);

		intersect([
			[first, true],
			[other, true],
			[second, false],
		]);
		intersect([[other, false]]);

		expect(callback.mock.calls.map(([entries]) => entries)).toEqual([
			[
				{ target: first, isIntersecting: true },
				{ target: second, isIntersecting: false },
			],
		]);
	});
});

describe('the matchMedia stand-in', () => {
	it('follows a query as it changes, and tells its listeners', () => {
		const query = matchMedia('(max-width: 10px)');
		const listener = jest.fn();
		query.addEventListener('change', listener);
		expect(query.matches).toBe(false);

		setMedia('(max-width: 10px)', true);
		setMedia('(max-width: 99px)', true);

		expect(query.matches).toBe(true);
		expect(listener).toHaveBeenCalledTimes(1);
	});
});

describe('the CSS.escape stand-in', () => {
	test.each([{ id: 'a.b:c' }, { id: 'über-uns' }, { id: 'two words' }])(
		'lets a selector find the id "$id"',
		({ id }) => {
			const element = add();
			element.id = id;

			expect(document.querySelector(`#${CSS.escape(id)}`)).toBe(element);
		},
	);
});

describe('the object URL stand-in', () => {
	it('holds what a URL was created for until it is revoked', () => {
		const blob = new Blob(['a']);

		const url = URL.createObjectURL(blob);
		expect(liveObjectUrls().get(url)).toBe(blob);

		URL.revokeObjectURL(url);
		expect(liveObjectUrls().size).toBe(0);
	});
});

describe('place', () => {
	it('gives an element the edges set', () => {
		const element = add();

		place(element, { top: 10, bottom: 30, left: 5 });

		expect(element.getBoundingClientRect()).toMatchObject({ top: 10, bottom: 30, left: 5 });
	});
});

describe('eventually', () => {
	it('waits for an assertion to hold', async () => {
		let ready = false;
		setTimeout(() => {
			ready = true;
		}, 20);

		await eventually(() => expect(ready).toBe(true));

		expect(ready).toBe(true);
	});

	it('fails with the reason when it never does', async () => {
		await expect(
			eventually(() => {
				throw new Error('not yet');
			}),
		).rejects.toThrow('not yet');
	});
});

describe('resetBrowser', () => {
	it('puts back everything a test can set', () => {
		add();
		document.head.append(document.createElement('link'));
		document.body.className = 'vscode-dark';
		setMedia('(max-width: 10px)', true);
		setWindowFocus(false);
		URL.createObjectURL(new Blob());

		resetBrowser();

		expect(document.documentElement.outerHTML).toBe('<html><head></head><body></body></html>');
		expect(matchMedia('(max-width: 10px)').matches).toBe(false);
		expect(document.hasFocus()).toBe(true);
		expect(liveObjectUrls().size).toBe(0);
	});
});
