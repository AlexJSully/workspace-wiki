/**
 * Runs the Docs Reader on a page of its own, for Cypress: the webview, and the extension's own host for it
 * over the files in `fixtures.ts`. Only VS Code itself is stood in for, by `vscode.ts`.
 *
 * URL parameters choose what the host serves:
 * - `fixture`: `default`, `noReadme`, or `empty`
 * - `theme`: a Docs Reader theme (`vscode`, `paper`, `slate`, `lagoon`)
 * - `vscode`: the VS Code theme kind the page pretends to have (`light`, `dark`, `hc`, `hcLight`), or
 *   one of VS Code's default themes (`light2026`, `dark2026`)
 * - `customCss=1`: load the fixture user stylesheet
 * - `logo=0`: send no logo
 * - `shortcut=0`: turn the `/` shortcut off, as the setting does
 * - `page`: a workspace-relative path to open on, as "Open in Docs Reader" does
 * - `source=repository`: pretend the Docs Reader shows a GitHub repository, under the image policy it gets
 * - `stream=1`: never finish the search for documents, so the tree stays empty and a search unanswered; the
 *   spec sends the rest
 */
import type { HostToView, ViewToHost } from '@docsReader/protocol';
import { DocsReaderManager } from '@docsReader/readerPanel';
import { createListedWorkspace } from '@sources/listedWorkspace';
import { WikiTreeSource } from '@tree/wikiTreeSource';
import type { WorkspaceLike } from '@types';
import { startApp } from '../app';
import { createVscodeBridge } from '../bridge';
import { files } from './fixtures';
import * as vscode from './vscode';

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
/** The classes VS Code puts on a webview's body for each theme kind, and one of our own that picks a default theme's colours. */
const THEME_CLASSES: Record<string, string[]> = {
	light: ['vscode-light'],
	dark: ['vscode-dark'],
	light2026: ['vscode-light', 'light-2026'],
	dark2026: ['vscode-dark', 'dark-2026'],
	hc: ['vscode-high-contrast'],
	hcLight: ['vscode-high-contrast-light', 'vscode-high-contrast'],
};
document.body.classList.add(...(THEME_CLASSES[params.get('vscode') ?? 'light'] ?? THEME_CLASSES.light));

/** Whether the Docs Reader shows a GitHub repository rather than the workspace. */
const isRepository = params.get('source') === 'repository';
if (isRepository) {
	// Added to the page's own policy, so an image must pass both.
	const policy = document.createElement('meta');
	policy.httpEquiv = 'Content-Security-Policy';
	policy.content = 'img-src blob:';
	document.head.append(policy);
}

const ROOT = vscode.Uri.parse('file:///workspace-root');
/** Whether the search for documents never ends. */
const isStreaming = params.get('stream') === '1';

/** Builds the workspace the extension reads, whose files are the fixture's. */
function createWorkspace(): WorkspaceLike {
	const held = files(params.get('fixture') ?? 'default', isRepository);
	if (params.get('logo') === '0') {
		held.delete('logo.svg');
	}

	const listing = { files: new Map([...held.keys()].map((path) => [path, undefined])) };
	const listed = createListedWorkspace(
		{
			name: 'acme/docs@main',
			repository: true,
			root: ROOT,
			list: async () => listing,
			read: async (path) => new TextEncoder().encode(held.get(path)),
		},
		listing,
	);
	return {
		...listed,
		...(!isRepository && { external: undefined }),
		...(isStreaming && { findFiles: () => new Promise(() => {}) }),
	};
}

/** Opens the Docs Reader as the extension does, then loads the webview of its tab in this page. */
async function openReader(root: HTMLElement): Promise<void> {
	Object.assign(vscode.settings, {
		includeGlobs: ['*.html', 'src/*'],
		'docsReader.theme': params.get('theme') ?? undefined,
		'docsReader.customCss': params.get('customCss') === '1' ? ['custom.css'] : undefined,
		'docsReader.searchShortcut': params.get('shortcut') !== '0',
	});
	const workspace = createWorkspace();
	const { asRelativePath, fs } = workspace;
	Object.assign(vscode.workspace, { asRelativePath, fs });

	const source = new WikiTreeSource(workspace);
	if (!isStreaming) {
		await source.load();
	}
	const page = params.get('page');
	const manager = new DocsReaderManager(vscode.Uri.parse('file:///extension'), workspace, source);
	manager.open(page ? vscode.Uri.joinPath(ROOT, page) : undefined);

	const [panel] = vscode.panels;
	window.__harness = {
		deliver: (message) => void panel.webview.postMessage(message),
		getPosted: () => [...panel.posted],
		clearPosted: () => {
			panel.posted.length = 0;
		},
		getState: () => panel.api.getState(),
	};
	startApp(root, createVscodeBridge(panel.api), { mermaidSrc: root.dataset.mermaidSrc, nonce: 'harness' });
}

const root = document.getElementById('app');
if (root) {
	void openReader(root);
}
