import type { HostToView, PageData, ReaderInfo, ReaderNode, ReaderRoute } from '@docsReader/protocol';
import type { HostBridge } from './bridge';
import { el, moveFocus } from './dom';
import { RouteHistory, classifyHref, decodeSafely, findHomePage, flattenFiles, sameRoute } from './helpers';
import { renderMermaid } from './mermaid';
import { NavTree, breadcrumbs } from './navTree';
import { PageMedia } from './pageMedia';
import { watchScrollers } from './scrollers';
import { SearchBox } from './searchBox';
import { Toc } from './toc';
import { landingView, loadingView, messageView, pageView, resultsView } from './views';

/** Settings the page passes the app from its own markup. */
export interface AppOptions {
	/** URL of the lazily loaded Mermaid bundle. */
	mermaidSrc?: string;
	/** The page's script nonce, required for the Mermaid script the app adds. */
	nonce?: string;
}

/**
 * Ids of the shell's own elements. Upper case, so no heading id (always lower case, from `slugify`)
 * can collide with them.
 */
const NAV_ID = 'WikiNav';
const MAIN_ID = 'WikiMain';

/**
 * The Docs Reader: routes between pages, the landing page, and search results, driven entirely by host
 * messages. The navigation, search field, and outline are their own classes; this one coordinates them.
 */
export class DocsReaderApp {
	private reader: ReaderInfo | undefined;
	private tree: ReaderNode[] = [];
	/** Whether a complete tree has arrived, so a wiki without a README is known to have none. */
	private treeKnown = false;
	/** The page the home route shows until the tree is known, when the host has found it. */
	private earlyHome: string | undefined;
	private readonly history: RouteHistory;
	private page: PageData | undefined;
	/** Stops drawing the shown page's diagrams; called before they are drawn again or the page is replaced. */
	private stopDrawing: (() => void) | undefined;
	/** Stops watching which parts of the shown page scroll; called before the page is replaced. */
	private stopWatching: (() => void) | undefined;
	/** A scroll position to keep when the page shown is rendered again, after a save or a refresh. */
	private keptScroll: { uri: string; top: number } | undefined;
	/** What the shown page's diagrams were drawn for. */
	private drawnFor: { dark: boolean; still: boolean } | undefined;

	private readonly shell: HTMLElement;
	private readonly brand: HTMLAnchorElement;
	private readonly backButton: HTMLButtonElement;
	private readonly forwardButton: HTMLButtonElement;
	private readonly navToggle: HTMLButtonElement;
	private readonly main: HTMLElement;
	/** Read out by a screen reader whenever its text changes. */
	private readonly status: HTMLElement;
	private readonly nav: NavTree;
	private readonly search: SearchBox;
	private readonly toc: Toc;
	private readonly media: PageMedia;

	/**
	 * @param root The element the Docs Reader renders into
	 * @param bridge The route to the host
	 * @param options Values the page markup supplies
	 */
	constructor(
		root: HTMLElement,
		private readonly bridge: HostBridge,
		private readonly options: AppOptions = {},
	) {
		const saved = bridge.getState() as { history?: unknown; expanded?: unknown; media?: unknown } | undefined;
		this.history = RouteHistory.fromJSON(saved?.history);
		const expanded = savedUris(saved?.expanded);
		this.media = new PageMedia(bridge, savedUris(saved?.media), () => this.saveState());

		this.shell = el('div', 'wiki');
		this.shell.dataset.state = 'loading';

		this.navToggle = el('button', 'icon-button nav-toggle');
		this.navToggle.type = 'button';
		this.navToggle.setAttribute('aria-label', 'Show navigation');
		this.navToggle.setAttribute('aria-expanded', 'false');
		this.navToggle.setAttribute('aria-controls', NAV_ID);
		this.navToggle.dataset.testid = 'nav-toggle';
		this.navToggle.innerHTML =
			'<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg>';

		this.brand = el('a', 'brand');
		this.brand.href = '#';
		this.brand.dataset.home = '';
		this.brand.dataset.testid = 'brand';

		this.search = new SearchBox((route) => {
			this.leaveSearch();
			this.go(route);
		});

		const historyButtons = el('div', 'history-buttons');
		this.backButton = historyButton('Back', 'history-back', 'M10 3 5 8l5 5');
		this.forwardButton = historyButton('Forward', 'history-forward', 'm6 3 5 5-5 5');
		historyButtons.append(this.backButton, this.forwardButton);

		const skip = el('button', 'skip-link', 'Skip to content');
		skip.type = 'button';
		skip.addEventListener('click', () => {
			const title = this.mainTitle();
			title.scrollIntoView({ block: 'nearest' });
			moveFocus(title);
		});

		const header = el('header', 'wiki-header');
		header.append(skip, this.navToggle, this.brand, this.search.element, historyButtons);

		const navElement = el('nav', 'wiki-nav');
		navElement.id = NAV_ID;
		navElement.setAttribute('aria-label', 'Docs');
		navElement.dataset.testid = 'nav';
		this.nav = new NavTree(navElement, expanded, () => this.saveState());

		this.main = el('main', 'wiki-main');
		this.main.id = MAIN_ID;
		this.main.tabIndex = -1;
		this.main.dataset.testid = 'main';

		const tocElement = el('aside', 'wiki-toc');
		tocElement.setAttribute('aria-label', 'On this page');
		tocElement.dataset.testid = 'toc';
		this.toc = new Toc(tocElement, this.main);

		this.status = el('p', 'visually-hidden');
		this.status.setAttribute('role', 'status');

		const body = el('div', 'wiki-body');
		body.append(navElement, this.main, tocElement);
		this.shell.append(header, body, this.status);
		root.replaceChildren(this.shell);

		this.bindEvents(navElement);
		this.fill(loadingView('Loading the wiki…'));
		bridge.subscribe((message) => this.receive(message));
		bridge.post({ type: 'ready' });
	}

	/**
	 * Handles a message from the host.
	 *
	 * @param message The message
	 */
	receive(message: HostToView): void {
		switch (message.type) {
			case 'init':
				this.applyInit(message);
				return;
			case 'tree':
				if (this.reader) {
					this.applyTree(message.tree, message.complete);
				}
				return;
			case 'reader':
				if (this.reader) {
					this.reader = message.reader;
					this.renderHeader(message.reader);
				}
				return;
			case 'page':
				if (this.shownPageUri() !== message.page.uri) {
					return;
				}
				if (this.page?.uri === message.page.uri) {
					this.keepScroll();
				}
				this.renderPage(message.page, message.fragment ?? this.currentFragment());
				return;
			case 'media':
				if (this.page?.uri === message.uri) {
					this.media.receive(message, this.main);
					if ('error' in message) {
						this.say('Some images could not be loaded.');
					}
				}
				return;
			case 'pageError':
				if (this.shownPageUri() === message.uri) {
					this.main.removeAttribute('aria-busy');
					const title = 'This page could not be shown';
					this.fill(messageView(title, message.message), `${title}. ${message.message}`);
				}
				return;
			case 'goto':
				// The reader may have moved on while the host resolved the link.
				if (message.fromUri && message.fromUri !== this.shownPageUri()) {
					return;
				}
				this.go({ kind: 'page', uri: message.uri, fragment: message.fragment });
				return;
			case 'searchPending':
				if (this.isSearching(message.query)) {
					this.fill(loadingView(`The search index is still being built. Searching for “${message.query}”…`));
				}
				return;
			case 'searchResults':
				if (this.isSearching(message.query)) {
					const view = resultsView(message.query, message.results, message.unread);
					const summary = [...view.querySelectorAll('.page-lede, .page-notice')];
					this.fill(view, summary.map((line) => line.textContent).join(' '));
					this.main.scrollTop = 0;
				}
				return;
		}
	}

	/**
	 * Moves to a route and records it in the history.
	 *
	 * @param route Where to go
	 */
	go(route: ReaderRoute): void {
		const current = this.history.current;
		const samePage =
			route.kind === 'page' &&
			current?.kind === 'page' &&
			current.uri === route.uri &&
			this.page?.uri === route.uri;
		this.history.push(route);
		if (!samePage) {
			this.show();
			return;
		}
		// Same page: only the anchor changes, so scroll rather than reload.
		this.saveState();
		if (route.kind === 'page' && route.fragment) {
			this.scrollToFragment(route.fragment);
		}
	}

	private isSearching(query: string): boolean {
		return sameRoute(this.history.current, { kind: 'search', query });
	}

	private applyInit({ reader, tree, complete, home, route }: Extract<HostToView, { type: 'init' }>): void {
		// A refresh re-sends the settings and tree while a page is open; keep the reader where they were on it.
		if (this.page && !route) {
			this.keepScroll();
		}
		this.reader = reader;
		this.earlyHome = home;
		this.setTree(tree, complete);
		this.applyTheme(reader);
		this.renderHeader(reader);
		this.shell.dataset.state = 'ready';
		if (reader.external) {
			// VS Code adds this to the context of every element inside, so a right-click command knows the source.
			this.shell.dataset.vscodeContext = JSON.stringify({ reader: reader.external.id });
		}

		if (route) {
			this.history.push(route);
		} else if (!this.history.current) {
			this.history.push({ kind: 'home' });
		}
		this.show();
	}

	private setTree(tree: ReaderNode[], complete: boolean): void {
		this.tree = tree;
		this.treeKnown ||= complete;
		this.search.setFiles(flattenFiles(tree));
		this.nav.update(tree, complete);
	}

	/** Takes a larger tree, leaving the page shown alone unless the tree settles what the home route shows. */
	private applyTree(tree: ReaderNode[], complete: boolean): void {
		const shown = this.shownPageUri();
		this.setTree(tree, complete);

		const uri = this.shownPageUri();
		if (this.history.current?.kind === 'home' && (uri !== shown || (!uri && complete))) {
			this.show();
			return;
		}
		const trail = this.main.querySelector('.breadcrumbs ol');
		if (trail && this.page) {
			// The Home link stays, since it may hold the keyboard focus.
			[...trail.children].slice(1).forEach((item) => item.remove());
			trail.append(...breadcrumbs(tree, this.page.uri).querySelectorAll('li:not(:first-child)'));
		}
	}

	private setPalette(reader: ReaderInfo): void {
		// High-contrast themes always win: their colours are an accessibility setting, not a style.
		const highContrast = document.body.classList.contains('vscode-high-contrast');
		this.shell.dataset.wikiTheme = highContrast ? 'vscode' : reader.theme;
	}

	/** Follows VS Code's colour theme and motion setting, drawing the page's diagrams again if their look changes. */
	private followVsCode(): void {
		if (!this.reader) {
			return;
		}
		this.setPalette(this.reader);
		const { dark, still } = this.diagramLook();
		const redraw = this.drawnFor?.dark !== dark || this.drawnFor.still !== still;
		const body = this.main.querySelector<HTMLElement>('.page-body');
		if (this.page && redraw && body) {
			this.drawDiagrams(body);
		}
	}

	private applyTheme(reader: ReaderInfo): void {
		this.setPalette(reader);

		for (const link of document.head.querySelectorAll('link[data-custom-css]')) {
			link.remove();
		}
		for (const href of reader.customCss) {
			const link = document.createElement('link');
			link.rel = 'stylesheet';
			link.href = href;
			link.dataset.customCss = '';
			document.head.appendChild(link);
		}
	}

	private renderHeader(reader: ReaderInfo): void {
		this.search.showShortcut(reader.searchShortcut);
		this.brand.replaceChildren();
		if (reader.logoSrc) {
			const logo = el('img', 'brand-logo');
			logo.src = reader.logoSrc;
			logo.alt = '';
			logo.dataset.testid = 'brand-logo';
			this.brand.append(logo);
		}
		const name = el('span', 'brand-name', reader.name);
		name.dataset.testid = 'brand-name';
		this.brand.append(name);
		this.brand.setAttribute('aria-label', `${reader.name} home`);
	}

	private bindEvents(navElement: HTMLElement): void {
		this.backButton.addEventListener('click', () => this.step(-1));
		this.forwardButton.addEventListener('click', () => this.step(1));
		this.navToggle.addEventListener('click', () => this.setNavOpen(this.shell.dataset.navOpen !== 'true'));
		document.addEventListener('keydown', (event) => this.onGlobalKey(event));
		// VS Code names its colour theme's kind and its motion setting in the body's classes.
		new MutationObserver(() => this.followVsCode()).observe(document.body, { attributeFilter: ['class'] });

		this.listenForClicks(this.shell);
		navElement.addEventListener('dblclick', (event) => {
			const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[data-uri]');
			if (link?.dataset.uri) {
				event.preventDefault();
				this.bridge.post({ type: 'openOriginal', uri: link.dataset.uri, mode: 'editor' });
			}
		});
	}

	/**
	 * Handles every click under an element: one set of listeners serves every page link, nav entry,
	 * breadcrumb, result, and button, and another each diagram, which is a document of its own.
	 *
	 * @param root The Docs Reader's shell, or the body of a diagram's frame
	 */
	private listenForClicks(root: HTMLElement): void {
		root.addEventListener('click', (event) => this.onClick(event));
		root.addEventListener('auxclick', (event) => {
			const link = (event.target as HTMLElement).closest('a');
			if (event.button === 1 && link) {
				event.preventDefault();
				this.activateLink(link, { middle: true, modified: false });
			}
		});
		root.addEventListener('mousedown', (event) => {
			// A middle press would otherwise start autoscroll before `auxclick` fires.
			if (event.button === 1 && (event.target as HTMLElement).closest('a')) {
				event.preventDefault();
			}
		});
	}

	private onGlobalKey(event: KeyboardEvent): void {
		const target = event.target as HTMLElement;
		const typing = target.closest('input, textarea, [contenteditable="true"]') !== null;

		const slash = event.key === '/' && !typing && this.reader?.searchShortcut;
		if (slash || (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey))) {
			event.preventDefault();
			this.search.focus();
			return;
		}
		// On macOS, Option+Arrow moves by a word in a text field.
		const movesByWord = typing && /^(Mac|iP)/.test(navigator.platform);
		if (event.altKey && !movesByWord && event.key === 'ArrowLeft') {
			event.preventDefault();
			this.step(-1);
		} else if (event.altKey && !movesByWord && event.key === 'ArrowRight') {
			event.preventDefault();
			this.step(1);
		} else if (event.key === 'Escape' && this.shell.dataset.navOpen === 'true') {
			this.setNavOpen(false);
		}
	}

	private onClick(event: MouseEvent): void {
		const target = event.target as HTMLElement;

		const folder = target.closest<HTMLButtonElement>('button[data-folder]');
		if (folder?.dataset.folder) {
			this.nav.toggle(folder.dataset.folder);
			return;
		}

		const open = target.closest<HTMLButtonElement>('button[data-open]');
		if (open && this.page) {
			const mode = open.dataset.open === 'editor' ? 'editor' : 'preview';
			this.bridge.post({ type: 'openOriginal', uri: this.page.uri, mode });
			return;
		}

		const link = target.closest('a');
		if (link) {
			event.preventDefault();
			// VS Code opens the link of any click that reaches the window, which would open it a second time
			// and without the host's checks.
			event.stopPropagation();
			this.activateLink(link, { middle: false, modified: event.ctrlKey || event.metaKey });
		}
	}

	/**
	 * Follows a link for a click. A middle click or Ctrl/Cmd+click opens a page in a new tab, and a
	 * middle click opens an external link inside VS Code rather than in the default browser.
	 *
	 * @param link The link clicked
	 * @param click Which button, and whether Ctrl or Cmd was held
	 */
	private activateLink(link: HTMLAnchorElement, click: { middle: boolean; modified: boolean }): void {
		const newTab = click.middle || click.modified;

		if (link.dataset.home !== undefined) {
			this.go({ kind: 'home' });
			return;
		}

		if (link.dataset.uri) {
			if (newTab) {
				this.bridge.post({ type: 'openInNewTab', uri: link.dataset.uri });
			} else {
				if (this.search.element.contains(link)) {
					this.leaveSearch();
				}
				this.go({ kind: 'page', uri: link.dataset.uri });
				this.setNavOpen(false);
			}
			return;
		}

		// A diagram's links are drawn by Mermaid, so they carry no `data-*` attributes and may be SVG links.
		const href = link.dataset.href ?? link.getAttribute('href') ?? link.getAttribute('xlink:href') ?? '';
		switch (link.dataset.linkKind ?? classifyHref(href)) {
			case 'anchor':
				if (!click.middle) {
					this.scrollToFragment(decodeSafely(href.slice(1)));
				}
				return;
			case 'external':
				this.bridge.post({ type: 'openExternal', url: href, integrated: click.middle });
				return;
			case 'internal':
				if (this.page) {
					this.bridge.post({ type: 'openLink', href, fromUri: this.page.uri, newTab });
				}
				return;
		}
	}

	private setNavOpen(open: boolean): void {
		const nav = document.activeElement?.closest(`#${NAV_ID}`);
		if (nav && !open && this.shell.dataset.navOpen === 'true') {
			// The narrow navigation hides, and would take the focus with it.
			moveFocus(this.navToggle);
		}
		this.shell.dataset.navOpen = String(open);
		this.navToggle.setAttribute('aria-expanded', String(open));
		this.navToggle.setAttribute('aria-label', open ? 'Hide navigation' : 'Show navigation');
	}

	private step(direction: -1 | 1): void {
		const route = direction < 0 ? this.history.back() : this.history.forward();
		if (!route) {
			return;
		}
		const buttons = [this.backButton, this.forwardButton];
		const [used, other] = direction < 0 ? buttons : buttons.reverse();
		const held = document.activeElement === used;
		this.show();

		// A button that turns itself off loses the focus.
		if (held && used.disabled) {
			moveFocus(other);
		}
	}

	/** Renders whatever the current route is. */
	private show(): void {
		this.release();
		this.saveState();
		this.backButton.disabled = !this.history.canGoBack;
		this.forwardButton.disabled = !this.history.canGoForward;

		const route = this.history.current ?? { kind: 'home' };
		const uri = this.shownPageUri();
		if (uri) {
			if (this.page?.uri !== uri) {
				// Emptied, so a page with the same title as the last one is read out too.
				this.say('');
			}
			this.page = undefined;
			this.nav.setActive(uri);
			this.main.setAttribute('aria-busy', 'true');
			const fragment = route.kind === 'page' ? route.fragment : undefined;
			this.bridge.post(fragment ? { type: 'navigate', uri, fragment } : { type: 'navigate', uri });
			return;
		}

		this.page = undefined;
		this.main.removeAttribute('aria-busy');
		this.nav.setActive(undefined);
		if (route.kind === 'search') {
			this.search.setQuery(route.query);
			this.fill(loadingView(`Searching for “${route.query}”…`));
			this.setTitle(`Search: ${route.query}`);
			this.bridge.post({ type: 'search', query: route.query });
			return;
		}
		this.bridge.post({ type: 'landing' });
		const name = this.reader?.name ?? 'Workspace Wiki';
		this.setTitle(name);
		if (this.treeKnown) {
			this.fill(landingView(name, this.tree, this.reader?.external), name);
		} else {
			this.fill(loadingView('Looking for the home page…'));
		}
	}

	/**
	 * Replaces the main area, clears its outline, and announces it. Focus in either moves to the new title.
	 *
	 * @param view The new contents
	 * @param said What a screen reader says of it
	 */
	private fill(view: HTMLElement, said = view.textContent ?? ''): void {
		const held = document.activeElement?.closest('.wiki-main, .wiki-toc');
		this.toc.clear();
		this.main.replaceChildren(view);
		if (held) {
			moveFocus(this.mainTitle());
		}
		this.say(said);
	}

	/** The title of what is shown, or the main area while it has none. */
	private mainTitle(): HTMLElement {
		return this.main.querySelector<HTMLElement>('.page-title') ?? this.main;
	}

	/** Moves the focus from the search field to the main area, where the page or results chosen appear. */
	private leaveSearch(): void {
		moveFocus(this.mainTitle());
	}

	/** Has a screen reader read a message, unless it is the one read last. */
	private say(message: string): void {
		if (this.status.textContent !== message) {
			this.status.textContent = message;
		}
	}

	private saveState(): void {
		this.bridge.setState({
			history: this.history.toJSON(),
			expanded: [...this.nav.expanded],
			media: [...this.media.accepted],
		});
	}

	/** The page the current route shows: its own, or the README the home route resolves to. */
	private shownPageUri(): string | undefined {
		const route = this.history.current;
		if (route?.kind === 'page') {
			return route.uri;
		}
		if (route?.kind !== 'home') {
			return undefined;
		}
		return findHomePage(this.tree)?.uri ?? (this.treeKnown ? undefined : this.earlyHome);
	}

	private currentFragment(): string | undefined {
		const route = this.history.current;
		return route?.kind === 'page' ? route.fragment : undefined;
	}

	private setTitle(title: string): void {
		document.title = title;
		this.bridge.post({ type: 'title', title });
	}

	private keepScroll(): void {
		const uri = this.page?.uri ?? this.shownPageUri();
		if (uri) {
			this.keptScroll = { uri, top: this.main.scrollTop };
		}
	}

	/** Stops work the shown page started before something replaces it. */
	private release(): void {
		this.media.release();
		this.stopDrawing?.();
		this.stopDrawing = undefined;
		this.stopWatching?.();
		this.stopWatching = undefined;
	}

	private renderPage(page: PageData, fragment: string | undefined): void {
		this.release();
		const kept = this.keptScroll?.uri === page.uri ? this.keptScroll.top : undefined;
		this.keptScroll = undefined;
		this.page = page;
		this.main.removeAttribute('aria-busy');
		this.setTitle(page.external && this.reader ? `${page.title} · ${this.reader.name}` : page.title);

		const { article, body } = pageView(page, this.tree, this.reader?.external?.repository);
		this.fill(article, page.title);
		this.nav.setActive(page.uri);
		this.toc.render(body);
		if (page.external) {
			this.media.show(page, body, this.reader?.name ?? 'another source');
		}

		if (kept !== undefined) {
			this.main.scrollTop = kept;
		} else if (fragment) {
			this.scrollToFragment(fragment, this.main.contains(document.activeElement));
		} else {
			this.main.scrollTop = 0;
		}

		this.drawDiagrams(body);
		this.stopWatching = watchScrollers(body);
	}

	/** Draws a page's diagrams, or draws them again, for the current colour theme and motion setting. */
	private drawDiagrams(body: HTMLElement): void {
		this.stopDrawing?.();
		this.drawnFor = this.diagramLook();
		this.stopDrawing = renderMermaid(body, {
			src: this.options.mermaidSrc,
			nonce: this.options.nonce,
			...this.drawnFor,
			onDraw: (diagram) => {
				// VS Code ignores its shortcuts while a diagram's frame has the focus. Text selected in it stays selected.
				diagram.addEventListener('click', () => {
					if (diagram.ownerDocument.getSelection()?.isCollapsed !== false) {
						this.main.focus({ preventScroll: true });
					}
				});
				this.listenForClicks(diagram);
			},
		});
	}

	private diagramLook(): { dark: boolean; still: boolean } {
		return { dark: this.isDark(), still: document.body.classList.contains('vscode-reduce-motion') };
	}

	private isDark(): boolean {
		if (matchMedia('(forced-colors: active)').matches) {
			return matchMedia('(prefers-color-scheme: dark)').matches;
		}
		const theme = this.shell.dataset.wikiTheme;
		if (theme === 'slate') {
			return true;
		}
		if (theme === 'vscode') {
			const classes = document.body.classList;
			return (
				classes.contains('vscode-dark') ||
				(classes.contains('vscode-high-contrast') && !classes.contains('vscode-high-contrast-light'))
			);
		}
		return false;
	}

	/**
	 * Scrolls to a heading or element on the shown page. Only the page is searched, so an id the shell
	 * itself uses can never be the target.
	 *
	 * @param fragment The id, as written after `#`
	 * @param takeFocus Whether the focus moves there too, as it does for a link followed
	 */
	private scrollToFragment(fragment: string, takeFocus = true): void {
		const find = (id: string) => this.main.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
		const target = find(fragment) ?? find(fragment.toLowerCase());
		if (target) {
			target.scrollIntoView({ block: 'start' });
			if (takeFocus) {
				moveFocus(target);
			}
			target.classList.add('target-flash');
			setTimeout(() => target.classList.remove('target-flash'), 1200);
		}
	}
}

/**
 * Reads a set of page URIs from saved state.
 *
 * @param saved The saved value
 * @returns The URIs in it
 */
function savedUris(saved: unknown): Set<string> {
	return new Set(Array.isArray(saved) ? saved.filter((uri): uri is string => typeof uri === 'string') : []);
}

/**
 * Creates a back or forward button for the header.
 *
 * @param label The button's accessible name
 * @param testid Its test id
 * @param path The SVG path of its arrow
 * @returns The button, disabled until there is history to move through
 */
function historyButton(label: string, testid: string, path: string): HTMLButtonElement {
	const button = el('button', 'icon-button');
	button.type = 'button';
	button.setAttribute('aria-label', label);
	button.title = `${label} (Alt+${label === 'Back' ? 'Left' : 'Right'})`;
	button.dataset.testid = testid;
	button.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}"/></svg>`;
	button.disabled = true;
	return button;
}

/**
 * Starts the Docs Reader in a page.
 *
 * @param root The element to render into
 * @param bridge The route to the host
 * @param options Values the page markup supplies
 * @returns The running app
 */
export function startApp(root: HTMLElement, bridge: HostBridge, options: AppOptions = {}): DocsReaderApp {
	return new DocsReaderApp(root, bridge, options);
}
