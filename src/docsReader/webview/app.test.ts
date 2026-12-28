import type { ReaderInfo, ReaderNode, ReaderRoute } from '@docsReader/protocol';
import { eventually, resize, setMedia } from '../../test/browserApis';
import { createMockBridge } from '../../test/mocks';
import { type AppOptions, startApp } from './app';
import { fullTree, pages } from './harness/fixtures';

const ROOT = 'file:///workspace-root';
const README = `${ROOT}/README.md`;
const GUIDE = `${ROOT}/getting-started.md`;
const ARCHITECTURE = `${ROOT}/docs/architecture.md`;
const DOCS = `${ROOT}/docs`;
const READER: ReaderInfo = { name: 'Atlas', theme: 'paper', customCss: [], searchShortcut: true };
const PAGES = pages('https://files.test');

/** What a test may choose about the Docs Reader it starts. */
interface Setup {
	reader?: Partial<ReaderInfo>;
	tree?: ReaderNode[];
	complete?: boolean;
	home?: string;
	route?: ReaderRoute;
	state?: unknown;
	options?: AppOptions;
	start?: typeof startApp;
}

/** Starts the Docs Reader and sends it the wiki, as the host does; the test sends the pages. */
function open({
	reader = {},
	tree = fullTree(),
	complete = true,
	home,
	route,
	state,
	options,
	start = startApp,
}: Setup = {}) {
	const root = document.createElement('div');
	document.body.append(root);
	const bridge = createMockBridge(state);
	const app = start(root, bridge, options);
	const init = { type: 'init', reader: { ...READER, ...reader }, tree, complete, home } as const;
	bridge.deliver({ ...init, route });

	const find = <E extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<E>(selector)!;
	return {
		app,
		bridge,
		/** Sends the wiki again, as a refresh does, with any changed settings. */
		refresh: (changes: Partial<ReaderInfo> = {}) =>
			bridge.deliver({ ...init, reader: { ...init.reader, ...changes } }),
		find,
		testId: <E extends HTMLElement = HTMLElement>(id: string) => find<E>(`[data-testid="${id}"]`),
		main: find('main'),
		shell: find('.wiki'),
		title: () => find('.page-title')?.textContent,
		status: () => find('[role="status"]').textContent,
		/** Sends a page the fixture holds, with any changes. */
		send: (uri: string, data = {}, fragment?: string) =>
			bridge.deliver({ type: 'page', page: { ...PAGES.get(uri)!, ...data }, fragment }),
		/** The messages posted since the last call. */
		posted: () => bridge.posted.splice(0),
	};
}

/** Opens the Docs Reader on a page that has arrived, with nothing posted yet. */
function openPage(uri = README, setup: Setup = {}) {
	const reader = open({ route: { kind: 'page', uri }, ...setup });
	reader.send(uri);
	reader.posted();
	return reader;
}

/** Presses a key on an element; returns whether the browser would still act on it. */
function press(key: string, init: KeyboardEventInit = {}, target: Element = document.body): boolean {
	return target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}

/** Clicks an element with a mouse button and modifier keys. */
function click(target: Element, init: MouseEventInit = {}): MouseEvent {
	const event = new MouseEvent(init.button === 1 ? 'auxclick' : 'click', {
		bubbles: true,
		cancelable: true,
		...init,
	});
	target.dispatchEvent(event);
	return event;
}

let listening: jest.SpyInstance;
beforeEach(() => {
	listening = jest.spyOn(document, 'addEventListener');
});
afterEach(() => {
	// A Docs Reader listens on the document for as long as its tab lives, so each test's has to be stopped.
	listening.mock.calls.forEach(([type, listener]) => document.removeEventListener(type, listener));
});

describe('starting', () => {
	it('tells the host it is ready, and waits for the wiki', () => {
		const root = document.createElement('div');
		const bridge = createMockBridge();

		startApp(root, bridge);

		expect(bridge.posted).toEqual([{ type: 'ready' }]);
		expect(root.querySelector('main')?.textContent).toBe('Loading the wiki…');
	});

	it('ignores a tree or settings that arrive before the wiki', () => {
		const root = document.createElement('div');
		const bridge = createMockBridge();
		startApp(root, bridge);

		bridge.deliver({ type: 'tree', tree: fullTree(), complete: true });
		bridge.deliver({ type: 'reader', reader: READER });

		expect(root.querySelector('[data-testid="nav-link"]')).toBeNull();
		expect(root.querySelector('[data-testid="brand"]')?.textContent).toBe('');
	});

	it('opens on the README, showing it once it arrives', () => {
		const { main, send, posted, title, status } = open();
		expect(posted()).toEqual([{ type: 'ready' }, { type: 'navigate', uri: README }]);
		expect(main.getAttribute('aria-busy')).toBe('true');

		send(README);

		expect(title()).toBe('Atlas Docs');
		expect(main.hasAttribute('aria-busy')).toBe(false);
		expect(status()).toBe('README');
		expect(document.title).toBe('README');
		expect(posted()).toEqual([{ type: 'title', title: 'README' }]);
	});

	it('opens on the page the host names', () => {
		const { posted } = open({ route: { kind: 'page', uri: GUIDE, fragment: 'main' } });

		expect(posted()).toContainEqual({ type: 'navigate', uri: GUIDE, fragment: 'main' });
	});

	it('returns to the page, open folders, and accepted images its tab saved', () => {
		const first = openPage(GUIDE);
		first.testId('nav-folder').click();
		const state = first.bridge.getState();
		expect(state).toMatchObject({ expanded: [DOCS], media: [] });

		const { posted, testId } = open({ state });

		expect(posted()).toContainEqual({ type: 'navigate', uri: GUIDE });
		expect(testId('nav-folder').getAttribute('aria-expanded')).toBe('true');
	});

	it('starts afresh from saved state it cannot read', () => {
		const { posted } = open({ state: { history: 'x', expanded: [1, null], media: {} } });

		expect(posted()).toContainEqual({ type: 'navigate', uri: README });
	});
});

describe('the home page', () => {
	const noReadme = fullTree().filter((node) => !node.isReadme);

	it('is a landing page in a wiki without a README', () => {
		const { title, posted, find } = open({ tree: noReadme });

		expect(title()).toBe('Atlas');
		expect(find('.landing-list')).not.toBeNull();
		expect(posted()).toContainEqual({ type: 'landing' });
	});

	it('waits for the rest of the tree before it settles for the landing page', () => {
		const { bridge, main, title } = open({ tree: [], complete: false });
		expect(main.textContent).toBe('Looking for the home page…');

		bridge.deliver({ type: 'tree', tree: noReadme, complete: false });
		expect(main.textContent).toBe('Looking for the home page…');

		bridge.deliver({ type: 'tree', tree: noReadme, complete: true });
		expect(title()).toBe('Atlas');
	});

	it('is the page the host found early, which the tree then leaves alone', () => {
		const { bridge, posted, send } = open({ tree: [], complete: false, home: README });
		expect(posted()).toContainEqual({ type: 'navigate', uri: README });
		send(README);
		posted();

		bridge.deliver({ type: 'tree', tree: fullTree(), complete: true });

		expect(posted()).toEqual([]);
	});
});

describe('host messages', () => {
	it('shows only the page it asked for', () => {
		const { send, title } = openPage(README);

		send(GUIDE);

		expect(title()).toBe('Atlas Docs');
	});

	it('says why a page could not be shown, unless the reader has moved on', () => {
		const { bridge, title, status, main } = open({ route: { kind: 'page', uri: GUIDE } });

		bridge.deliver({ type: 'pageError', uri: README, message: 'Gone.' });
		expect(title()).toBeUndefined();

		bridge.deliver({ type: 'pageError', uri: GUIDE, message: 'Gone.' });
		expect(title()).toBe('This page could not be shown');
		expect(status()).toBe('This page could not be shown. Gone.');
		expect(main.hasAttribute('aria-busy')).toBe(false);
	});

	it('follows a link the host resolved, unless the reader has left the page it was on', () => {
		const { bridge, posted } = openPage(README);

		bridge.deliver({ type: 'goto', uri: ARCHITECTURE, fromUri: GUIDE });
		expect(posted()).toEqual([]);

		bridge.deliver({ type: 'goto', uri: ARCHITECTURE, fragment: 'overview', fromUri: README });
		expect(posted()).toEqual([{ type: 'navigate', uri: ARCHITECTURE, fragment: 'overview' }]);
	});

	it('updates the header when the settings change', () => {
		const { bridge, testId } = openPage(README, { reader: { logoSrc: 'https://files.test/logo.svg' } });
		expect(testId<HTMLImageElement>('brand-logo').src).toBe('https://files.test/logo.svg');

		bridge.deliver({ type: 'reader', reader: { ...READER, name: 'Borealis' } });

		expect(testId('brand-name').textContent).toBe('Borealis');
		expect(testId('brand').getAttribute('aria-label')).toBe('Borealis home');
		expect(testId('brand-logo')).toBeNull();
	});

	it('adds the folders above a page to its trail when the tree arrives, keeping the Home link', () => {
		const { bridge, find, send } = open({ tree: [], complete: false, route: { kind: 'page', uri: ARCHITECTURE } });
		send(ARCHITECTURE);
		const home = find('[data-home][href]:not(.brand)');
		expect(find('.breadcrumbs').textContent).toBe('Home');

		bridge.deliver({ type: 'tree', tree: fullTree(), complete: true });

		expect(find('.breadcrumbs').textContent).toBe('HomeDocsArchitecture');
		expect(home.isConnected).toBe(true);
	});

	it('takes images only for the page shown, and says once that some are missing', () => {
		const { bridge, find, status } = openPage(ARCHITECTURE, {
			reader: { external: { id: 'a', repository: true } },
		});
		bridge.deliver({ type: 'page', page: { ...PAGES.get(ARCHITECTURE)!, external: true } });
		const placeholder = () => find('[data-media-src="images/diagram.svg"]');
		const answer = { type: 'media', src: 'images/diagram.svg', error: 'Too large.' } as const;

		bridge.deliver({ ...answer, uri: README });
		expect(placeholder()).not.toBeNull();

		bridge.deliver({ ...answer, uri: ARCHITECTURE });
		expect(placeholder()).toBeNull();
		expect(status()).toBe('Some images could not be loaded.');
	});

	it('names the source in the title of an external page', () => {
		const { send } = openPage(README, { reader: { external: { id: 'a', repository: true } } });

		send(README, { external: true });

		expect(document.title).toBe('README · Atlas');
	});
});

describe('searching', () => {
	const search = { kind: 'search', query: 'scan' } as const;

	it('asks the host, says when the index is not ready, then shows the results', () => {
		const { bridge, main, posted, status, title } = open({ route: search });
		expect(posted()).toContainEqual({ type: 'search', query: 'scan' });
		expect(main.textContent).toBe('Searching for “scan”…');
		expect(document.title).toBe('Search: scan');

		bridge.deliver({ type: 'searchPending', query: 'scan' });
		expect(main.textContent).toContain('still being built');

		bridge.deliver({ type: 'searchResults', query: 'scan', results: [], unread: 2 });
		expect(title()).toBe('Results for “scan”');
		expect(status()).toBe(
			'No pages match. Try fewer or different words. 2 pages could be searched by title and path only.',
		);
	});

	it('ignores the answer to an earlier search', () => {
		const { bridge, main } = open({ route: search });

		bridge.deliver({ type: 'searchPending', query: 'old' });
		bridge.deliver({ type: 'searchResults', query: 'old', results: [] });

		expect(main.textContent).toBe('Searching for “scan”…');
	});

	it('moves the focus from the search field to the page when a search is made', () => {
		const { testId, main, posted } = openPage(README);
		const input = testId<HTMLInputElement>('search-input');
		input.focus();
		input.value = 'scan';

		press('Enter', {}, input);

		expect(posted()).toContainEqual({ type: 'search', query: 'scan' });
		expect(document.activeElement).toBe(main);
	});
});

describe('moving between pages', () => {
	it('goes back and forward, turning off a button with nowhere to go', () => {
		const { app, testId, posted } = openPage(README);
		const back = testId<HTMLButtonElement>('history-back');
		const forward = testId<HTMLButtonElement>('history-forward');
		expect([back.disabled, forward.disabled]).toEqual([true, true]);
		app.go({ kind: 'page', uri: GUIDE });
		expect([back.disabled, forward.disabled]).toEqual([false, true]);
		posted();

		back.focus();
		back.click();

		expect(posted()).toEqual([{ type: 'navigate', uri: README }]);
		expect([back.disabled, forward.disabled]).toEqual([true, false]);
		expect(document.activeElement).toBe(forward);
	});

	it('moves the focus to the new title when it was in the page replaced', () => {
		const { app, find, send } = openPage(README);
		find('.page-body a').focus();

		app.go({ kind: 'page', uri: GUIDE });
		send(GUIDE);

		expect(document.activeElement).toBe(find('.page-title'));
		expect(document.activeElement?.textContent).toBe('Getting Started');
	});

	it('leaves the focus where it is when it was outside the page', () => {
		const { app, testId, send } = openPage(README);
		testId('nav-link').focus();

		app.go({ kind: 'page', uri: GUIDE });
		send(GUIDE);

		expect(document.activeElement).toBe(testId('nav-link'));
	});

	it('keeps the scroll position when the page is saved or the wiki refreshed, and starts others at the top', () => {
		const { app, main, send, refresh } = openPage(README);
		main.scrollTop = 300;

		send(README);
		expect(main.scrollTop).toBe(300);

		refresh();
		main.scrollTop = 0;
		send(README);
		expect(main.scrollTop).toBe(300);

		app.go({ kind: 'page', uri: GUIDE });
		send(GUIDE);
		expect(main.scrollTop).toBe(0);

		main.scrollTop = 200;
		app.go({ kind: 'page', uri: README });
		send(README);
		expect(main.scrollTop).toBe(0);
	});

	it('scrolls to a heading named by the link, in any case', () => {
		const scroll = jest.spyOn(Element.prototype, 'scrollIntoView');
		const { send, find } = open({ route: { kind: 'page', uri: GUIDE } });

		send(GUIDE, {}, 'First-Run');

		expect(scroll.mock.contexts).toEqual([find('#first-run')]);
	});

	it('scrolls within the page shown rather than asking for it again', () => {
		const { app, posted, find } = openPage(GUIDE);

		app.go({ kind: 'page', uri: GUIDE, fragment: 'main' });

		expect(posted()).toEqual([]);
		expect(document.activeElement).toBe(find('#main'));
	});
});

describe('clicking', () => {
	it.each([
		{ how: 'a click', init: {}, type: 'navigate' },
		{ how: 'Ctrl+click', init: { ctrlKey: true }, type: 'openInNewTab' },
		{ how: 'Cmd+click', init: { metaKey: true }, type: 'openInNewTab' },
		{ how: 'a middle click', init: { button: 1 }, type: 'openInNewTab' },
	])('answers $how on a page in the navigation with $type', ({ init, type }) => {
		const { find, posted } = openPage(README);

		click(find(`[data-testid="nav-link"][data-uri="${GUIDE}"]`), init);

		expect(posted()).toEqual([{ type, uri: GUIDE }]);
	});

	it.each([
		{ how: 'click', init: {}, integrated: false, newTab: false },
		{ how: 'middle click', init: { button: 1 }, integrated: true, newTab: true },
	])('sends links in a page to the host on a $how', ({ init, integrated, newTab }) => {
		const { find, posted } = openPage(README);

		click(find('.page-body a[data-link-kind="external"]'), init);
		click(find('.page-body a[data-link-kind="internal"]'), init);

		expect(posted()).toEqual([
			{ type: 'openExternal', url: 'https://example.com/docs', integrated },
			{ type: 'openLink', href: 'getting-started.md', fromUri: README, newTab },
		]);
	});

	it('keeps link clicks from the browser and from VS Code, which would open them again', () => {
		const { find } = openPage(README);
		const outside = jest.fn();
		window.addEventListener('click', outside);

		const event = click(find('.page-body a'));
		window.removeEventListener('click', outside);

		expect(event.defaultPrevented).toBe(true);
		expect(outside).not.toHaveBeenCalled();
	});

	it('jumps to a heading for a link within the page', () => {
		const { find, posted } = openPage(README);

		click(find('.page-body a[href="#install"]'));

		expect(document.activeElement).toBe(find('#install'));
		expect(posted()).toEqual([]);
	});

	it('goes home from the name in the header', () => {
		const { testId, posted } = openPage(GUIDE);

		click(testId('brand'));

		expect(posted()).toEqual([{ type: 'navigate', uri: README }]);
	});

	it.each([
		{ button: 'open-preview', mode: 'preview' },
		{ button: 'edit-source', mode: 'editor' },
	])('opens the file itself from $button', ({ button, mode }) => {
		const { testId, posted } = openPage(README);

		testId(button).click();

		expect(posted()).toEqual([{ type: 'openOriginal', uri: README, mode }]);
	});

	it('opens a page for editing on a double click in the navigation', () => {
		const { find, posted } = openPage(README);

		find(`[data-testid="nav-link"][data-uri="${GUIDE}"]`).dispatchEvent(
			new MouseEvent('dblclick', { bubbles: true }),
		);

		expect(posted()).toEqual([{ type: 'openOriginal', uri: GUIDE, mode: 'editor' }]);
	});

	it('stops a middle press on a link from scrolling the page', () => {
		const { find } = openPage(README);
		const middlePress = (target: Element) =>
			!target.dispatchEvent(new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true }));

		expect(middlePress(find('.page-body a'))).toBe(true);
		expect(middlePress(find('.page-body p'))).toBe(false);
	});

	it('skips to the title of the page', () => {
		const { find } = openPage(README);

		find('.skip-link').click();

		expect(document.activeElement).toBe(find('.page-title'));
	});
});

describe('the narrow navigation', () => {
	it('opens and closes from its button, which says what it does next', () => {
		const { testId, shell } = openPage(README);
		const toggle = testId('nav-toggle');

		toggle.click();
		expect(shell.dataset.navOpen).toBe('true');
		expect(toggle.getAttribute('aria-expanded')).toBe('true');
		expect(toggle.getAttribute('aria-label')).toBe('Hide navigation');

		toggle.click();
		expect(shell.dataset.navOpen).toBe('false');
		expect(toggle.getAttribute('aria-label')).toBe('Show navigation');
	});

	it('closes on Escape, handing the focus inside it to the button', () => {
		const { testId, shell } = openPage(README);
		testId('nav-toggle').click();
		testId('nav-link').focus();

		press('Escape', {}, testId('nav-link'));

		expect(shell.dataset.navOpen).toBe('false');
		expect(document.activeElement).toBe(testId('nav-toggle'));
	});

	it('closes when a page is chosen', () => {
		const { find, testId, shell } = openPage(README);
		testId('nav-toggle').click();

		click(find(`[data-testid="nav-link"][data-uri="${GUIDE}"]`));

		expect(shell.dataset.navOpen).toBe('false');
	});
});

describe('keyboard shortcuts', () => {
	it.each([
		{ keys: '/', key: '/', init: {} },
		{ keys: 'Ctrl+K', key: 'k', init: { ctrlKey: true } },
		{ keys: 'Cmd+K', key: 'K', init: { metaKey: true } },
	])('moves to the search field on $keys', ({ key, init }) => {
		const { testId } = openPage(README);

		expect(press(key, init)).toBe(false);

		expect(document.activeElement).toBe(testId('search-input'));
	});

	it('leaves / alone when the setting is off, and hides its hint', () => {
		const { find } = openPage(README, { reader: { searchShortcut: false } });

		expect(press('/')).toBe(true);

		expect(document.activeElement).toBe(document.body);
		expect(find('kbd').hidden).toBe(true);
	});

	it('leaves / to a field the reader is typing in', () => {
		const { testId } = openPage(README);

		expect(press('/', {}, testId('search-input'))).toBe(true);
	});

	it('goes back and forward with Alt and the arrows', () => {
		const { app, posted } = openPage(README);
		app.go({ kind: 'page', uri: GUIDE });
		posted();

		press('ArrowLeft', { altKey: true });
		press('ArrowRight', { altKey: true });

		expect(posted()).toEqual([
			{ type: 'navigate', uri: README },
			{ type: 'navigate', uri: GUIDE },
		]);
	});

	it.each([
		{ platform: 'MacIntel', leaves: 'leaves', untouched: true },
		{ platform: 'Win32', leaves: 'takes', untouched: false },
	])('$leaves Alt+Left in the search field on $platform', ({ platform, untouched }) => {
		jest.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
		const { testId } = openPage(README);

		expect(press('ArrowLeft', { altKey: true }, testId('search-input'))).toBe(untouched);
	});
});

describe('appearance', () => {
	it('uses the theme set, but always the one of a high-contrast VS Code', async () => {
		const { shell } = openPage(README, { reader: { theme: 'lagoon' } });
		expect(shell.dataset.wikiTheme).toBe('lagoon');

		document.body.classList.add('vscode-high-contrast');
		await eventually(() => expect(shell.dataset.wikiTheme).toBe('vscode'));

		document.body.classList.remove('vscode-high-contrast');
		await eventually(() => expect(shell.dataset.wikiTheme).toBe('lagoon'));
	});

	it("loads the reader's stylesheets, replacing the ones before", () => {
		const { refresh } = open({ reader: { customCss: ['https://files.test/a.css', 'https://files.test/b.css'] } });
		const sheets = () => [...document.head.querySelectorAll('link')].map(({ href }) => href);
		expect(sheets()).toEqual(['https://files.test/a.css', 'https://files.test/b.css']);

		refresh({ customCss: ['https://files.test/c.css'] });

		expect(sheets()).toEqual(['https://files.test/c.css']);
	});

	it('names an external source to the right-click menu', () => {
		const { shell } = open({ reader: { external: { id: 'acme', repository: true } } });

		expect(shell.dataset.vscodeContext).toBe('{"reader":"acme"}');
	});

	it('makes wide code a Tab stop until the page is replaced', () => {
		const { app, find } = openPage(ARCHITECTURE);
		const block = find('.code-block');
		resize(block, { scrollWidth: 900, clientWidth: 400 });
		expect(block.getAttribute('tabindex')).toBe('0');

		app.go({ kind: 'page', uri: README });
		resize(block, { scrollWidth: 400, clientWidth: 400 });

		expect(block.getAttribute('tabindex')).toBe('0');
	});
});

describe('diagrams', () => {
	/** Stands in for the Mermaid bundle, which needs the layout engine jsdom does not have. */
	const BUNDLE = `
		window.looks = [];
		window.mermaid = {
			initialize: ({ theme }) => window.looks.push(theme),
			run: async ({ nodes: [node] }) => {
				node.innerHTML = '<svg viewBox="0 0 100 50"><a href="https://example.com/a"><text>A</text></a></svg>';
			},
		};
	`;

	/** Opens a page with a diagram and waits until it is drawn. */
	async function openDrawn(theme: ReaderInfo['theme']) {
		let start: typeof startApp | undefined;
		jest.isolateModules(() => {
			start = (require('./app') as typeof import('./app')).startApp;
		});
		const reader = openPage(ARCHITECTURE, {
			reader: { theme },
			options: { mermaidSrc: 'https://files.test/mermaid.js', nonce: 'abc' },
			start,
		});
		const script = document.head.querySelector('script')!;
		expect(script.nonce).toBe('abc');
		window.mermaidSource = BUNDLE;
		script.dispatchEvent(new Event('load'));
		const frame = () => reader.find<HTMLIFrameElement>('.mermaid-rendered iframe');
		await eventually(() => expect(frame()).not.toBeNull());
		const workshop = document.querySelector<HTMLIFrameElement>('.mermaid-workshop')!;
		return { ...reader, frame, looks: (workshop.contentWindow as unknown as { looks: string[] }).looks };
	}

	it.each([
		{ theme: 'paper', classes: [], media: [], look: 'default' },
		{ theme: 'slate', classes: [], media: [], look: 'dark' },
		{ theme: 'vscode', classes: ['vscode-light'], media: [], look: 'default' },
		{ theme: 'vscode', classes: ['vscode-dark'], media: [], look: 'dark' },
		{ theme: 'paper', classes: ['vscode-high-contrast'], media: [], look: 'dark' },
		{
			theme: 'slate',
			classes: ['vscode-high-contrast', 'vscode-high-contrast-light'],
			media: [],
			look: 'default',
		},
		{ theme: 'slate', classes: [], media: ['(forced-colors: active)'], look: 'default' },
		{
			theme: 'paper',
			classes: [],
			media: ['(forced-colors: active)', '(prefers-color-scheme: dark)'],
			look: 'dark',
		},
	] as const)('are drawn $look for $theme with $classes and $media', async ({ theme, classes, media, look }) => {
		document.body.classList.add(...classes);
		media.forEach((query) => setMedia(query, true));

		const { looks } = await openDrawn(theme);

		expect(looks).toEqual([look]);
	});

	it('are drawn again when VS Code changes to a dark theme, and not for an unrelated change', async () => {
		const { frame, looks } = await openDrawn('vscode');
		const before = frame();

		document.body.classList.add('unrelated');
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(looks).toEqual(['default']);

		document.body.classList.add('vscode-dark');
		await eventually(() => expect(before.isConnected).toBe(false));
		expect(looks).toEqual(['default', 'dark']);
	});

	it('are drawn again without motion when VS Code asks for less', async () => {
		const { frame } = await openDrawn('paper');

		document.body.classList.add('vscode-reduce-motion');

		await eventually(() => expect(frame().srcdoc).toContain('@media all{'));
	});

	it('open their links through the host, and give the focus back to the page', async () => {
		const { frame, main, posted } = await openDrawn('paper');

		click(frame().contentDocument!.querySelector('a')!);
		expect(posted()).toEqual([{ type: 'openExternal', url: 'https://example.com/a', integrated: false }]);

		click(frame().contentDocument!.body);
		expect(document.activeElement).toBe(main);
	});
});
