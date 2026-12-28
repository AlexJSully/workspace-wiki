/**
 * Runs the Wiki Site webview on a page of its own, with a fake extension host, for Cypress.
 *
 * URL parameters choose what the fake host serves:
 * - `fixture`: `default`, `noReadme`, or `empty`
 * - `theme`: a site theme (`vscode`, `paper`, `slate`, `lagoon`)
 * - `vscode`: the VS Code theme kind the page pretends to have (`light`, `dark`, `hc`, `hcLight`)
 * - `customCss=1`: load the fixture user stylesheet
 * - `logo=0`: send no logo
 * - `shortcut=0`: turn the `/` shortcut off, as the setting does
 * - `page`: a workspace-relative path to open on, as "Open in Wiki Site" does
 * - `source=repository`: pretend the site shows a GitHub repository, under the image policy it gets
 * - `stream=1`: start with no tree, and answer a search only with `searchPending`; the spec sends the rest
 */
import type { HostToView, SearchResult, SiteRoute, SiteTheme, ViewToHost } from '@site/protocol';
import { searchDocs } from '@site/searchDocs';
import { startApp } from '../app';
import type { HostBridge } from '../bridge';
import { TREES, pages } from './fixtures';

/** What specs reach through `window.__harness`. */
interface Harness {
	/** Delivers a message as the host would. */
	deliver(message: HostToView): void;
	/** Every message the webview has posted, oldest first. */
	getPosted(): ViewToHost[];
	/** Forgets the posted messages. */
	clearPosted(): void;
	/** The state the webview last saved. */
	getState(): unknown;
}

declare global {
	// eslint-disable-next-line no-unused-vars
	interface Window {
		__harness: Harness;
		__xss?: number;
	}
}

const params = new URLSearchParams(location.search);
/** The classes VS Code puts on a webview's body for each theme kind. */
const THEME_CLASSES: Record<string, string[]> = {
	light: ['vscode-light'],
	dark: ['vscode-dark'],
	hc: ['vscode-high-contrast'],
	hcLight: ['vscode-high-contrast-light', 'vscode-high-contrast'],
};
document.body.classList.add(...(THEME_CLASSES[params.get('vscode') ?? 'light'] ?? THEME_CLASSES.light));

const tree = (TREES[params.get('fixture') ?? 'default'] ?? TREES.default)();
const repository = params.get('source') === 'repository';
const pageData = pages(location.origin, repository);
if (repository) {
	// Added to the page's own policy, so an image must pass both.
	const policy = document.createElement('meta');
	policy.httpEquiv = 'Content-Security-Policy';
	policy.content = 'img-src blob:';
	document.head.append(policy);
}
const ROOT = 'file:///workspace-root';
const streaming = params.get('stream') === '1';

const posted: ViewToHost[] = [];
const listeners = new Set<(message: HostToView) => void>();
let state: unknown;

/** Hands a message to the webview asynchronously, as `postMessage` does. */
function deliver(message: HostToView): void {
	queueMicrotask(() => listeners.forEach((listener) => listener(message)));
}

/** Resolves a relative link the way the extension does, for the fixture's flat set of pages. */
function resolve(href: string, fromUri: string): { uri: string; fragment?: string } | undefined {
	const [pathPart, fragment] = href.split('#');
	const fromDir = fromUri.slice(ROOT.length, fromUri.lastIndexOf('/'));
	const segments: string[] = [];
	for (const segment of `${fromDir}/${pathPart}`.split('/')) {
		if (segment === '..') {
			segments.pop();
		} else if (segment && segment !== '.') {
			segments.push(segment);
		}
	}
	const uri = `${ROOT}/${segments.join('/')}`;
	if (pageData.has(uri)) {
		return { uri, fragment };
	}
	const landing = [...pageData.keys()].find((key) => key === `${uri}/README.md` || key === `${uri}/index.md`);
	return landing ? { uri: landing, fragment } : undefined;
}

/** Answers a search with the extension's own ranking over the fixture pages. */
function search(query: string): SearchResult[] {
	const docs = [...pageData.values()].map((page) => ({
		uri: page.uri,
		title: page.title,
		path: page.path,
		text: page.content ?? '',
	}));
	return searchDocs(docs, query);
}

/** The image the fake repository holds. */
const DIAGRAM = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>';

/** Plays the extension host's part for one webview message. */
function handle(message: ViewToHost): void {
	switch (message.type) {
		case 'ready': {
			const theme = (params.get('theme') ?? 'vscode') as SiteTheme;
			const startPage = params.get('page');
			const route: SiteRoute | undefined = startPage ? { kind: 'page', uri: `${ROOT}/${startPage}` } : undefined;
			deliver({
				type: 'init',
				site: {
					name: repository ? 'acme/docs@main' : 'Atlas',
					theme,
					customCss: params.get('customCss') === '1' ? [`${location.origin}/fixtures/custom.css`] : [],
					searchShortcut: params.get('shortcut') !== '0',
					...(params.get('logo') !== '0' &&
						!repository && { logoSrc: `${location.origin}/fixtures/logo.svg` }),
					...(repository && { external: { id: ROOT, repository } }),
				},
				tree: streaming ? [] : tree,
				complete: !streaming,
				route,
			});
			return;
		}
		case 'navigate': {
			const page = pageData.get(message.uri);
			deliver(
				page
					? { type: 'page', page, fragment: message.fragment }
					: { type: 'pageError', uri: message.uri, message: 'This page is not part of the wiki.' },
			);
			return;
		}
		case 'openLink': {
			const target = message.newTab ? undefined : resolve(message.href, message.fromUri);
			if (target) {
				deliver({ type: 'goto', ...target, fromUri: message.fromUri });
			}
			return;
		}
		case 'loadMedia':
			for (const src of message.sources) {
				const answer = { type: 'media', uri: message.uri, src } as const;
				deliver(
					src.endsWith('diagram.svg')
						? { ...answer, data: new TextEncoder().encode(DIAGRAM), mimeType: 'image/svg+xml' }
						: { ...answer, error: 'It was not found.' },
				);
			}
			return;
		case 'search':
			deliver(
				streaming
					? { type: 'searchPending', query: message.query }
					: { type: 'searchResults', query: message.query, results: search(message.query) },
			);
			return;
		default:
			return;
	}
}

const bridge: HostBridge = {
	post(message) {
		posted.push(message);
		handle(message);
	},
	subscribe(listener) {
		listeners.add(listener);
		return () => listeners.delete(listener);
	},
	getState: () => state,
	setState(next) {
		state = next;
	},
};

window.__harness = {
	deliver,
	getPosted: () => [...posted],
	clearPosted: () => {
		posted.length = 0;
	},
	getState: () => state,
};

const root = document.getElementById('app');
if (root) {
	startApp(root, bridge, { mermaidSrc: root.dataset.mermaidSrc, nonce: 'harness' });
}
