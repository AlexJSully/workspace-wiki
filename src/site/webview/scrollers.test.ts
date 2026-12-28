import { notifyResize, resize } from '../../test/browserApis';
import { watchScrollers } from './scrollers';

const WIDE = { scrollWidth: 900, clientWidth: 400 };
const FITS = { scrollWidth: 400, clientWidth: 400 };

/** Puts a page body in the document. */
function pageWith(html: string): HTMLElement {
	const body = document.createElement('div');
	body.innerHTML = html;
	document.body.append(body);
	return body;
}

/** The attributes that make an element a named Tab stop. */
function tabStop(element: Element): Record<string, string | null> {
	return {
		tabindex: element.getAttribute('tabindex'),
		role: element.getAttribute('role'),
		label: element.getAttribute('aria-label'),
	};
}

const NONE = { tabindex: null, role: null, label: null };

describe('watchScrollers', () => {
	test.each([
		{ kind: 'code block', html: '<pre><code>x</code></pre>', selector: 'pre', label: 'Scrollable code' },
		{
			kind: 'table',
			html: '<div class="table-scroll"><table></table></div>',
			selector: '.table-scroll',
			label: 'Scrollable table',
		},
	])('makes a $kind a named Tab stop only while it is wider than the page', ({ html, selector, label }) => {
		const body = pageWith(html);
		const scroller = body.querySelector(selector)!;
		watchScrollers(body);

		resize(scroller, FITS);
		expect(tabStop(scroller)).toEqual(NONE);

		resize(scroller, WIDE);
		expect(tabStop(scroller)).toEqual({ tabindex: '0', role: 'group', label });

		resize(scroller, FITS);
		expect(tabStop(scroller)).toEqual(NONE);
	});

	it('keeps the role and name the document wrote, whether or not the element scrolls', () => {
		const body = pageWith('<pre role="img" aria-label="A cat">=^.^=</pre>');
		const drawing = body.querySelector('pre')!;
		watchScrollers(body);

		resize(drawing, WIDE);
		expect(tabStop(drawing)).toEqual({ tabindex: '0', role: 'img', label: 'A cat' });

		resize(drawing, FITS);
		expect(tabStop(drawing)).toEqual({ tabindex: null, role: 'img', label: 'A cat' });
	});

	test.each([
		{ contents: 'code', html: '<pre><code>x</code></pre>' },
		{ contents: 'table', html: '<div class="table-scroll"><table></table></div>' },
	])('notices a $contents that widens inside a scroller of the same size', ({ contents, html }) => {
		const body = pageWith(html);
		const child = body.querySelector(contents)!;
		const scroller = child.parentElement!;
		watchScrollers(body);
		resize(scroller, FITS);

		Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: 900 });
		notifyResize(child);

		expect(scroller.getAttribute('tabindex')).toBe('0');
	});

	it('leaves a diagram block alone', () => {
		const body = pageWith('<pre class="mermaid">flowchart LR</pre>');
		const diagram = body.querySelector('pre')!;
		watchScrollers(body);

		resize(diagram, WIDE);

		expect(tabStop(diagram)).toEqual(NONE);
	});

	it('stops watching when told to', () => {
		const body = pageWith('<pre><code>x</code></pre>');
		const block = body.querySelector('pre')!;
		const stop = watchScrollers(body);

		stop();
		resize(block, WIDE);

		expect(tabStop(block)).toEqual(NONE);
	});
});
