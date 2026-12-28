import { eventually } from '../../test/browserApis';
import type { MermaidOptions } from './mermaid';

const SRC = 'https://files.test/mermaid.js';

/**
 * Stands in for the Mermaid bundle, which needs the layout engine jsdom does not have. A block's text is
 * the markup drawn inside its `<svg>`; `broken` and `misspelled` fail as Mermaid does, `blank` draws nothing, and `wide` draws past its edges.
 */
const BUNDLE = `
	window.settings = [];
	window.mermaid = {
		initialize: (config) => window.settings.push(config),
		run: async ({ nodes: [node] }) => {
			const source = node.textContent;
			if (source === 'broken') throw new Error('Parse error on line 1');
			if (source === 'misspelled') throw { str: 'Unknown word', message: 'Unknown word' };
			if (source === 'blank') return;
			const overflow = source === 'wide' ? 'overflow="visible"' : '';
			node.innerHTML = '<svg viewBox="0 0 100 50" ' + overflow + '>' + source + '</svg>';
			node.firstChild.getBBox = () => ({ x: -10, y: 5, width: 200, height: 60 });
		},
	};
`;

/** Loads a copy of the module that has not opened its hidden frame yet. */
function load(): typeof import('./mermaid') {
	let loaded: typeof import('./mermaid') | undefined;
	jest.isolateModules(() => {
		loaded = require('./mermaid');
	});
	return loaded!;
}

/** Ends the load of the latest script added, as a browser does once it has run. */
function finishLoading(outcome: 'load' | 'error' = 'load', bundle = BUNDLE): void {
	window.mermaidSource = bundle;
	[...document.head.querySelectorAll('script')].at(-1)?.dispatchEvent(new Event(outcome));
}

/** Puts a page holding one block per source in the document, with a way to draw it. */
function setUp(...sources: string[]) {
	const { renderMermaid } = load();
	const page = document.createElement('div');
	for (const source of sources) {
		const block = document.createElement('pre');
		block.className = 'mermaid';
		block.style.padding = '10px';
		block.textContent = source;
		Object.defineProperty(block, 'clientWidth', { value: 320 });
		page.append(block);
	}
	document.body.append(page);
	const onDraw = jest.fn();
	const draw = (options: Partial<MermaidOptions> = {}) =>
		renderMermaid(page, { src: SRC, nonce: 'abc', dark: false, still: false, onDraw, ...options });
	return { page, blocks: [...page.querySelectorAll('pre')], onDraw, draw };
}

const frameOf = (block: Element) => block.querySelector('iframe')!;
const drawingIn = (block: Element) => frameOf(block).contentDocument!.querySelector('svg')!;
const workshop = () => document.querySelector<HTMLIFrameElement>('.mermaid-workshop')!;
const settings = () => (workshop().contentWindow as unknown as { settings: Record<string, unknown>[] }).settings;
const drawn = (block: Element) => eventually(() => expect(block.classList).toContain('mermaid-rendered'));

describe('renderMermaid', () => {
	it('shows each drawing in a frame of its own that cannot run script', async () => {
		const { blocks, onDraw, draw } = setUp('<g id="a"></g>', '<g id="b"></g>');

		draw();
		finishLoading();
		await drawn(blocks[1]);

		expect(blocks.map((block) => drawingIn(block).innerHTML)).toEqual(['<g id="a"></g>', '<g id="b"></g>']);
		expect(blocks.map((block) => frameOf(block).getAttribute('sandbox'))).toEqual([
			'allow-same-origin',
			'allow-same-origin',
		]);
		expect(blocks[0].childNodes).toHaveLength(1);
		expect(onDraw.mock.calls).toEqual(blocks.map((block) => [frameOf(block).contentDocument!.body]));
	});

	it('gives the frame the proportions of the drawing, and the drawing the width of its block', async () => {
		const { blocks, draw } = setUp('<g></g>');

		draw();
		finishLoading();
		await drawn(blocks[0]);

		expect(frameOf(blocks[0]).style.maxWidth).toBe('100px');
		expect(workshop().style.width).toBe('300px');
	});

	it('widens the view of a drawing that reaches past its own edges', async () => {
		const { blocks, draw } = setUp('wide');

		draw();
		finishLoading();
		await drawn(blocks[0]);

		expect(drawingIn(blocks[0]).getAttribute('viewBox')).toBe('-10 0 200 65');
		expect(frameOf(blocks[0]).style.maxWidth).toBe('200px');
	});

	test.each([
		{ content: 'its own title', source: '<title>Request flow</title>', title: 'Request flow' },
		{ content: 'no title', source: '<g></g>', title: 'Diagram 1' },
	])('names a frame for a diagram with $content "$title"', async ({ source, title }) => {
		const { blocks, draw } = setUp(source);

		draw();
		finishLoading();
		await drawn(blocks[0]);

		expect(frameOf(blocks[0]).title).toBe(title);
	});

	test.each([
		{ content: 'a link', source: '<a href="b.md">B</a>', tabindex: null },
		{ content: 'nothing to use', source: '<g></g>', tabindex: '-1' },
	])('makes a diagram with $content a Tab stop only if it has something to reach', async ({ source, tabindex }) => {
		const { blocks, draw } = setUp(source);

		draw();
		finishLoading();
		await drawn(blocks[0]);

		expect(frameOf(blocks[0]).getAttribute('tabindex')).toBe(tabindex);
	});

	it('writes the tooltip of a node where the browser shows it', async () => {
		const { blocks, draw } = setUp('<g title="More about A"></g>');

		draw();
		finishLoading();
		await drawn(blocks[0]);

		expect(drawingIn(blocks[0]).querySelector('g > title')?.textContent).toBe('More about A');
	});

	test.each([
		{ dark: true, theme: 'dark' },
		{ dark: false, theme: 'default' },
	])('uses the $theme palette, and settings a diagram cannot change', async ({ dark, theme }) => {
		const { blocks, draw } = setUp('<g></g>');

		draw({ dark });
		finishLoading();
		await drawn(blocks[0]);

		expect(settings()).toEqual([
			expect.objectContaining({
				theme,
				securityLevel: 'strict',
				dompurifyConfig: { ALLOW_DATA_ATTR: false },
				secure: expect.arrayContaining(['themeCSS', 'dompurifyConfig']),
			}),
		]);
	});

	test.each([
		{ still: true, media: '@media all{' },
		{ still: false, media: '@media (prefers-reduced-motion:reduce){' },
	])('stops animations for "$media" when still is $still', async ({ still, media }) => {
		const { blocks, draw } = setUp('<g></g>');

		draw({ still });
		finishLoading();
		await drawn(blocks[0]);

		expect(frameOf(blocks[0]).srcdoc).toContain(`${media}*{animation:none!important}}`);
	});

	test.each([
		{ source: 'broken', reason: 'Parse error on line 1' },
		{ source: 'misspelled', reason: 'Unknown word' },
		{ source: 'blank', reason: 'Mermaid drew nothing' },
	])('keeps the source of a $source diagram, says why, and draws the next', async ({ source, reason }) => {
		const { page, blocks, draw } = setUp(source, '<g></g>');

		draw();
		finishLoading();
		await drawn(blocks[1]);

		expect(blocks[0].textContent).toBe(source);
		expect(page.querySelector('.mermaid-error')?.textContent).toBe(`This diagram could not be drawn: ${reason}`);
		expect(blocks[0].nextElementSibling?.className).toBe('mermaid-error');
	});

	it('draws a block again from its source, keeping the focus and one frame', async () => {
		const { blocks, draw } = setUp('<a href="b.md">B</a>');
		draw();
		finishLoading();
		await drawn(blocks[0]);
		const before = frameOf(blocks[0]);
		before.focus();

		draw({ dark: true });
		await eventually(() => expect(before.isConnected).toBe(false));

		expect(blocks[0].querySelectorAll('iframe')).toHaveLength(1);
		expect(drawingIn(blocks[0]).textContent).toBe('B');
		expect(document.activeElement).toBe(frameOf(blocks[0]));
		expect(settings().map(({ theme }) => theme)).toEqual(['default', 'dark']);
	});

	it('does not draw a failed block again', async () => {
		const { page, blocks, draw } = setUp('broken');
		draw();
		finishLoading();
		await eventually(() => expect(blocks[0].classList).toContain('mermaid-failed'));

		draw();
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(page.querySelectorAll('.mermaid-error')).toHaveLength(1);
	});

	it('draws nothing more once stopped', async () => {
		const { blocks, onDraw, draw } = setUp('<g></g>', '<g></g>');

		const stop = draw();
		onDraw.mockImplementation(stop);
		finishLoading();
		await drawn(blocks[0]);
		await new Promise((resolve) => setTimeout(resolve, 20));

		expect(onDraw).toHaveBeenCalledTimes(1);
		expect(blocks[1].innerHTML).toBe('&lt;g&gt;&lt;/g&gt;');
	});

	it('leaves a block as it was when stopped while its frame opens', async () => {
		const { blocks, onDraw, draw } = setUp('<g></g>');
		const stop = draw();
		const framed = new Promise<void>((resolve) => {
			new MutationObserver((_changes, observer) => {
				observer.disconnect();
				stop();
				resolve();
			}).observe(blocks[0], { childList: true });
		});

		finishLoading();
		await framed;
		await eventually(() => expect(blocks[0].querySelector('iframe')).toBeNull());

		expect(blocks[0].textContent).toBe('<g></g>');
		expect(onDraw).not.toHaveBeenCalled();
	});

	test.each([
		{ failure: 'cannot be loaded', outcome: 'error', bundle: '', reason: `${SRC} could not be loaded` },
		{ failure: 'does not start', outcome: 'load', bundle: '', reason: 'Mermaid did not load' },
	] as const)('marks every block when Mermaid $failure, and tries again on the next page', async (failure) => {
		const { page, blocks, draw } = setUp('<g></g>', '<g></g>');
		draw();
		finishLoading(failure.outcome, failure.bundle);
		await eventually(() => expect(page.querySelectorAll('.mermaid-error')).toHaveLength(2));
		expect(page.querySelector('.mermaid-error')?.textContent).toContain(failure.reason);
		expect(document.querySelector('.mermaid-workshop')).toBeNull();

		// The page is shown again with its blocks as they were.
		blocks.forEach((block) => block.classList.remove('mermaid-failed'));
		draw();
		finishLoading();

		await drawn(blocks[1]);
	});

	test.each([
		{ page: 'without a diagram', sources: [], src: SRC },
		{ page: 'without the address of Mermaid', sources: ['<g></g>'], src: undefined },
	])('loads nothing for a page $page', ({ sources, src }) => {
		const { draw } = setUp(...sources);

		draw({ src });

		expect(document.head.querySelector('script')).toBeNull();
	});

	describe('events inside a diagram', () => {
		/** Draws one diagram and listens for an event on the page around it. */
		async function listenFor(type: string) {
			const { page, blocks, draw } = setUp('<a href="b.md">B</a>');
			draw();
			finishLoading();
			await drawn(blocks[0]);
			const heard = jest.fn((event: Event) => event.preventDefault());
			page.addEventListener(type, heard);
			return { frame: frameOf(blocks[0]), inside: drawingIn(blocks[0]), heard };
		}

		it('passes a key press on to the page, and its cancelling back', async () => {
			const { inside, heard } = await listenFor('keydown');
			const press = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true });

			inside.dispatchEvent(press);

			expect(heard).toHaveBeenCalledTimes(1);
			expect((heard.mock.calls[0][0] as KeyboardEvent).key).toBe('/');
			expect(press.defaultPrevented).toBe(true);
		});

		test.each([{ modifier: 'metaKey' }, { modifier: 'ctrlKey' }])(
			'leaves copying with $modifier to the browser',
			async ({ modifier }) => {
				const { inside, heard } = await listenFor('keydown');

				inside.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', [modifier]: true, bubbles: true }));

				expect(heard).not.toHaveBeenCalled();
			},
		);

		it('passes a right-click on at its place in the page', async () => {
			const { frame, inside, heard } = await listenFor('contextmenu');
			frame.getBoundingClientRect = () => new DOMRect(100, 200, 50, 50);

			inside.dispatchEvent(new MouseEvent('contextmenu', { clientX: 5, clientY: 6, bubbles: true }));

			expect(heard.mock.calls[0][0]).toMatchObject({ clientX: 105, clientY: 206 });
		});
	});
});
