import { findHomePage } from '@docsReader/webview/helpers';
import { getFileName, mapConcurrently, withoutLinks } from '@utils';
import * as vscode from 'vscode';
import { parseViewMessage } from './messages';
import { loadPageContent } from './pageContent';
import type { HostToView, PageData, ReaderRoute, ViewToHost } from './protocol';
import type { DocsReaderManager } from './readerPanel';

/**
 * Creates a random nonce for the webview's Content Security Policy.
 *
 * @returns 32 hex characters
 */
function createNonce(): string {
	const bytes = new Uint8Array(16);
	globalThis.crypto.getRandomValues(bytes);
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Tells the user about a failure the Docs Reader cannot recover from by itself.
 *
 * @param action What failed, to follow "Workspace Wiki could not"
 * @param error What was thrown
 */
export function showFailure(action: string, error: unknown): void {
	const reason = error instanceof Error ? error.message : String(error);
	void vscode.window.showErrorMessage(withoutLinks(`Workspace Wiki could not ${action}: ${reason}`));
}

/** One Docs Reader tab: its webview document, and the messages between it and the host. */
export class DocsReaderTab {
	/** The page this tab shows or is loading; undefined on the landing page and in search results. */
	currentUri: string | undefined;
	/** A route to send with the next `init`, set when the tab was opened, or shown again, on a page. */
	private pendingRoute: ReaderRoute | undefined;
	/** The page the tab opened on, unless that is the home page of the complete tree. */
	private openedOn: string | undefined;
	private readonly created = performance.now();
	private pageSent = false;
	/** Kept from the start, since reading `panel.webview` throws once the tab is closed. */
	private readonly webview: vscode.Webview;

	/**
	 * @param manager The manager owning this tab
	 * @param panel The VS Code webview panel
	 * @param route The page to open on, if not the home page
	 */
	constructor(
		private readonly manager: DocsReaderManager,
		readonly panel: vscode.WebviewPanel,
		route?: ReaderRoute,
	) {
		this.pendingRoute = route;
		this.openedOn = route?.kind === 'page' ? route.uri : undefined;
		this.webview = panel.webview;
		this.webview.html = this.renderHtml();
		this.webview.onDidReceiveMessage((raw) => {
			const message = parseViewMessage(raw);
			if (message) {
				this.handleMessage(message).catch((error) => showFailure('complete that action', error));
			}
		});
	}

	/**
	 * Brings the tab forward, optionally moving it to a page.
	 *
	 * A hidden tab's webview is unloaded and reloads when shown, and a message posted before it is
	 * ready is lost, so for a hidden tab the route waits and goes out with the reloaded page's `init`.
	 *
	 * @param route The page to show
	 */
	reveal(route?: ReaderRoute): void {
		const visible = this.panel.visible;
		this.panel.reveal();
		if (route?.kind !== 'page') {
			return;
		}
		if (visible) {
			this.post({ type: 'goto', uri: route.uri, fragment: route.fragment });
		} else {
			this.pendingRoute = route;
		}
	}

	/**
	 * Posts a message to the webview, which drops it once the tab is closed.
	 *
	 * @param message The message
	 */
	post(message: HostToView): void {
		void this.webview.postMessage(message);
	}

	/** Sends the webview its settings and the tree loaded so far, with any route the tab was opened on. */
	async sendInit(): Promise<void> {
		const home = this.pendingRoute ? undefined : await this.manager.findReadme();
		this.openedOn ??= home;
		const route = this.pendingRoute;
		this.pendingRoute = undefined;
		const reader = this.manager.readerInfo(this.webview);
		this.post({ type: 'init', reader, ...this.manager.treeState(), home, route });
	}

	/**
	 * Re-renders the page if this tab is showing it.
	 *
	 * @param uri `uri.toString()` of the changed page
	 */
	async reloadIfShowing(uri: string): Promise<void> {
		if (this.currentUri === uri) {
			await this.sendPage(uri);
		}
	}

	private async handleMessage(message: ViewToHost): Promise<void> {
		switch (message.type) {
			case 'ready':
				await this.sendInit();
				return;
			case 'navigate':
				await this.sendPage(message.uri, message.fragment);
				return;
			case 'landing':
				this.currentUri = undefined;
				return;
			case 'title':
				this.panel.title = message.title.trim() || this.manager.readerName();
				return;
			case 'openLink':
				await this.manager.openLink(this, message.href, message.fromUri, message.newTab);
				return;
			case 'openExternal':
				await this.manager.openExternal(message.url, message.integrated);
				return;
			case 'openOriginal': {
				const node = await this.manager.findDoc(message.uri);
				if (node) {
					await this.manager.openOriginal(node.uri, message.mode);
				}
				return;
			}
			case 'loadMedia':
				await this.sendMedia(message.uri, message.sources);
				return;
			case 'openInNewTab': {
				const node = await this.manager.findDoc(message.uri);
				if (node) {
					this.manager.open(node.uri, { newTab: true });
				}
				return;
			}
			case 'search': {
				this.currentUri = undefined;
				if (!this.manager.searchReady) {
					this.post({ type: 'searchPending', query: message.query });
				}
				const results = await this.manager.search(message.query);
				const unread = await this.manager.countUnread();
				this.post({ type: 'searchResults', query: message.query, results, ...(unread > 0 && { unread }) });
				return;
			}
		}
	}

	private async sendPage(uri: string, fragment?: string): Promise<void> {
		this.currentUri = uri;
		try {
			// Only pages `findDoc` knows are served: a webview asking for any other URI does not get its contents.
			const node = await this.manager.findDoc(uri);
			if (!node) {
				this.post({ type: 'pageError', uri, message: 'This page is not part of the wiki.' });
				return;
			}

			const { kind, content, language, truncated } = await loadPageContent(node.uri, (target) =>
				this.manager.workspace.fs.readFile(target),
			);
			const folder = vscode.Uri.joinPath(node.uri, '..');
			const external = this.manager.workspace.external !== undefined;
			const imageSrc = external
				? encodeURIComponent(getFileName(node.uri.path))
				: this.webview.asWebviewUri(node.uri).toString();
			const page: PageData = {
				uri,
				title: node.title,
				path: node.path,
				kind,
				content,
				language,
				truncated,
				description: node.description,
				resourceBase: external ? '' : this.webview.asWebviewUri(folder).toString(),
				rootBase: external
					? ''
					: this.webview.asWebviewUri(this.manager.workspaceFolderOf(node.uri) ?? folder).toString(),
				fileSrc: kind === 'image' ? imageSrc : undefined,
				...(external && { external }),
			};
			this.post({ type: 'page', page, fragment });
			if (!this.pageSent) {
				this.pageSent = true;
				// A page the reader picked, from the landing page for example, says nothing about opening.
				if (uri === (this.openedOn ?? findHomePage(this.manager.treeState().tree)?.uri)) {
					this.manager.log?.(`Sent the first page after ${Math.round(performance.now() - this.created)} ms.`);
				}
			}
		} catch (error: unknown) {
			const reason = error instanceof Error ? error.message : String(error);
			this.post({ type: 'pageError', uri, message: `Could not read this file: ${reason}` });
		}
	}

	/**
	 * Sends the images of an external page, which is the only way its webview can show one. Runs only
	 * when the reader asked for them, on the page the tab is showing.
	 *
	 * @param uri `uri.toString()` of the page
	 * @param sources Each image's `src` as written in the page
	 */
	private async sendMedia(uri: string, sources: string[]): Promise<void> {
		if (!this.manager.workspace.external || this.currentUri !== uri) {
			return;
		}
		await mapConcurrently([...new Set(sources)], async (src) => {
			try {
				const image = await this.manager.readImage(src, uri);
				this.post({ type: 'media', uri, src, ...image });
			} catch (error) {
				this.post({ type: 'media', uri, src, error: error instanceof Error ? error.message : String(error) });
			}
		});
	}

	private renderHtml(): string {
		const { webview } = this;
		const nonce = createNonce();
		const asset = (file: string) =>
			webview.asWebviewUri(vscode.Uri.joinPath(this.manager.extensionUri, 'dist', 'webview', file)).toString();
		const csp = [
			"default-src 'none'",
			// An external page can load no image itself: the Docs Reader makes a `blob:` of each one the host sends.
			`img-src ${this.manager.workspace.external ? 'blob:' : `${webview.cspSource} https: data:`}`,
			// Mermaid writes inline styles into the diagrams it draws.
			`style-src ${webview.cspSource} 'unsafe-inline'`,
			`font-src ${webview.cspSource}`,
			`script-src 'nonce-${nonce}'`,
			// `default-src` does not cover these two.
			"base-uri 'none'",
			"form-action 'none'",
		].join('; ');

		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('reader.css')}">
<title>Workspace Wiki</title>
</head>
<body>
<div id="app" data-mermaid-src="${asset('mermaid.js')}"></div>
<script nonce="${nonce}" src="${asset('reader.js')}"></script>
</body>
</html>`;
	}
}
