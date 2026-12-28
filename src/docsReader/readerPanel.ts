import { openInEditor, openInPreview } from '@controllers';
import { buildPatterns, readSettings } from '@scanner';
import { buildTree } from '@tree/buildTree';
import { readExternalFrontMatter } from '@tree/loadWikiTree';
import { WikiTreeSource } from '@tree/wikiTreeSource';
import type { TreeNode, WorkspaceLike } from '@types';
import { getFileName, isReadmeFile, matchesGlobPattern, resolveSettingPath } from '@utils';
import * as vscode from 'vscode';
import { type ReaderBranding, findReaderBranding } from './branding';
import { confirmLink } from './linkWarning';
import { type LinkTarget, containingFolder, resolveDocLink } from './links';
import { parseReaderContext, toReaderNode } from './messages';
import { imageTypeOf } from './pageContent';
import {
	EXTERNAL_SCHEMES,
	READER_VIEW_TYPE,
	type ReaderInfo,
	type ReaderNode,
	type ReaderRoute,
	type ReaderTheme,
} from './protocol';
import { DocsReaderTab, showFailure } from './readerTab';
import { SearchIndex } from './search';

/** Themes the `workspaceWiki.docsReader.theme` setting accepts. */
const READER_THEMES: readonly ReaderTheme[] = ['vscode', 'paper', 'slate', 'lagoon'];
/**
 * Command of VS Code's integrated browser. Each call opens the URL in a new browser tab, since it
 * creates a fresh editor unless given a `reuseUrlFilter`. Present in desktop VS Code builds that ship
 * the integrated browser, and absent elsewhere.
 */
const INTEGRATED_BROWSER_COMMAND = 'workbench.action.browser.open';
/** Command of the built-in Simple Browser, used where the integrated browser is not available. */
const SIMPLE_BROWSER_COMMAND = 'simpleBrowser.api.open';
/** Schemes a link may open in the default browser or mail client. */
const OPENABLE_SCHEMES = new Set(EXTERNAL_SCHEMES);
/** Schemes the integrated browser can load. */
const BROWSABLE_SCHEMES = new Set(['http', 'https']);
/** Documents of a repository whose text a search covers at most, since each is downloaded for it. */
const MAX_REPOSITORY_SEARCH = 300;

/**
 * Parses an address and drops the user name and password, which can pass for the site's name.
 *
 * @param url A valid address
 * @returns The address as it is opened
 */
function withoutLogin(url: string): string {
	const parsed = new URL(url);
	parsed.username = '';
	parsed.password = '';
	return parsed.href;
}

/** Options for {@link DocsReaderManager.open}. */
export interface OpenReaderOptions {
	/** Open another tab rather than revealing the existing one. */
	newTab?: boolean;
	/** Editor group to open in; the active group by default. */
	viewColumn?: vscode.ViewColumn;
}

/**
 * Owns every Docs Reader tab: the shared tree, the search index, and the settings they render.
 *
 * The tree comes from the same {@link WikiTreeSource} the sidebar uses, so the Docs Reader always shows the
 * documents, order, and titles the sidebar does. Tabs open before it is complete and grow with it.
 *
 * Every URI the webview can make the host act on, through a message or a right-click command, is
 * checked here: a page must be in the wiki tree, or have been opened by the extension itself while the
 * tree loaded, and any other file must sit inside a workspace folder.
 *
 * A manager whose workspace is `external` shows content the user may not know. Its pages load nothing
 * by themselves, every link out of the wiki is confirmed first, and the workspace's stylesheets and logo
 * do not apply to it.
 */
export class DocsReaderManager implements vscode.Disposable {
	private readonly tabs = new Set<DocsReaderTab>();
	/** Pages the extension itself opened while the tree loaded, by `uri.toString()`; served until the tree is reloaded. */
	private readonly opened = new Set<string>();
	private branding: Promise<ReaderBranding> | undefined;
	/** The load the newest {@link refresh} started. */
	private refreshing: Promise<TreeNode[]> | undefined;
	private logo: vscode.Uri | undefined;
	/** Whether the search index covers the current tree; a repository's is built for its first search. */
	private indexed = false;
	/** Called when the last tab closes. */
	onEmpty: (() => void) | undefined;
	private readonly searchIndex: SearchIndex;
	private readonly sourceListener: vscode.Disposable;

	/**
	 * @param extensionUri The extension's install location, holding the webview bundle and icon
	 * @param workspace The workspace API used to discover and read documents
	 * @param source The tree to show; the extension shares one with the sidebar
	 * @param log Receives how long opening a page and building the search index took
	 */
	constructor(
		readonly extensionUri: vscode.Uri,
		readonly workspace: WorkspaceLike,
		private readonly source: WikiTreeSource = new WikiTreeSource(workspace),
		readonly log?: (message: string) => void,
	) {
		this.searchIndex = new SearchIndex((uri) => workspace.fs.readFile(uri));
		this.sourceListener = source.onDidChange(() => this.onTreeChange());
	}

	/**
	 * Opens the Docs Reader, or reveals the tab already open.
	 *
	 * @param target A page to show; when omitted, a new tab shows the home page and an open one stays as it is
	 * @param options Whether to open another tab, and in which editor group
	 * @returns The tab showing the Docs Reader
	 */
	open(target?: vscode.Uri, options: OpenReaderOptions = {}): DocsReaderTab {
		const route: ReaderRoute | undefined = target ? { kind: 'page', uri: target.toString() } : undefined;
		if (target) {
			this.source.target = target;
			if (!this.source.complete) {
				this.opened.add(target.toString());
			}
		}
		const existing = options.newTab ? undefined : [...this.tabs].pop();
		if (existing) {
			existing.reveal(route);
			return existing;
		}

		const panel = vscode.window.createWebviewPanel(
			READER_VIEW_TYPE,
			this.readerName(),
			options.viewColumn ?? vscode.ViewColumn.Active,
			{
				enableScripts: true,
				enableForms: false,
				enableFindWidget: true,
				localResourceRoots: [
					vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
					...(this.workspace.external
						? []
						: [
								vscode.Uri.joinPath(this.extensionUri, 'media'),
								...this.folders.map((folder) => folder.uri),
							]),
				],
			},
		);

		const tab = new DocsReaderTab(this, panel, route);
		this.tabs.add(tab);
		panel.onDidDispose(() => this.closeTab(tab));
		void this.applyBranding(tab);
		if (this.source.complete) {
			if (this.tabs.size === 1) {
				this.indexTree();
			}
		} else {
			this.getTree().catch((error) => showFailure('load the wiki', error));
		}
		return tab;
	}

	/** The open tabs. */
	get openTabs(): readonly DocsReaderTab[] {
		return [...this.tabs];
	}

	/**
	 * Loads the tree, logo, and search text again, and re-sends every tab its settings and tree once it is
	 * loaded, so it shows the current documents and settings. Of several refreshes during one
	 * load, only the newest re-sends or reports a failure.
	 */
	refresh(): void {
		this.source.refresh();
		this.branding = undefined;
		if (this.tabs.size === 0) {
			this.opened.clear();
			return;
		}
		const opened = [...this.opened];
		this.tabs.forEach((tab) => void this.applyBranding(tab));
		const refreshing = this.getTree();
		this.refreshing = refreshing;
		refreshing.then(
			() => {
				if (this.refreshing !== refreshing) {
					return;
				}
				opened.forEach((uri) => this.opened.delete(uri));
				this.tabs.forEach((tab) => void tab.sendInit());
			},
			(error) => {
				if (this.refreshing === refreshing) {
					showFailure('load the wiki', error);
				}
			},
		);
	}

	/**
	 * Keeps the Docs Reader current after a document is saved: its search text is re-read and any tab
	 * showing it re-renders.
	 *
	 * @param uri The saved document
	 */
	async handleSave(uri: vscode.Uri): Promise<void> {
		const node = this.source.files.get(uri.toString());
		await Promise.all([
			node && this.searchIndex.update(node),
			...[...this.tabs].map((tab) => tab.reloadIfShowing(uri.toString())),
		]);
	}

	/**
	 * Loads the wiki tree, sharing one load between every tab and the sidebar until the next {@link refresh}.
	 *
	 * @returns The tree's roots
	 */
	getTree(): Promise<TreeNode[]> {
		return this.source.load();
	}

	/**
	 * The part of the tree loaded so far, as the webview receives it.
	 *
	 * @returns The nodes, and whether they are all of them
	 */
	treeState(): { tree: ReaderNode[]; complete: boolean } {
		return { tree: this.source.tree.map(toReaderNode), complete: this.source.complete };
	}

	/**
	 * Looks a page up by URI, waiting for the complete tree unless the page is already in it or the
	 * extension itself opened it.
	 *
	 * @param uri `uri.toString()` of the page
	 * @returns The page's node, or undefined when it is neither
	 */
	async findDoc(uri: string): Promise<TreeNode | undefined> {
		const known = this.source.files.get(uri);
		if (known) {
			return known;
		}
		if (this.opened.has(uri)) {
			return this.readOpened(vscode.Uri.parse(uri));
		}
		await this.getTree();
		return this.source.files.get(uri);
	}

	/** Whether a search answers at once, rather than after the tree and then the search index are built. */
	get searchReady(): boolean {
		return this.source.complete && this.indexed && this.searchIndex.ready;
	}

	/**
	 * Searches the wiki.
	 *
	 * @param query The user's query
	 * @returns Ranked results
	 */
	async search(query: string) {
		await this.getTree();
		if (!this.indexed) {
			void this.buildIndex();
		}
		return this.searchIndex.search(query);
	}

	/**
	 * Counts the pages {@link search} covers by title and path only.
	 *
	 * @returns How many
	 */
	countUnread(): Promise<number> {
		return this.searchIndex.countUnread();
	}

	/**
	 * Reads an image shown on a page.
	 *
	 * @param src The image's `src` as written
	 * @param fromUri `uri.toString()` of the page it is on, which must be a wiki page
	 * @returns The image's bytes and media type
	 * @throws When it is not an image inside the wiki's folders, or cannot be read
	 */
	async readImage(src: string, fromUri: string): Promise<{ data: Uint8Array<ArrayBuffer>; mimeType: string }> {
		const from = await this.findDoc(fromUri);
		const target = from && resolveDocLink(src, from.uri, this.source.files, this.linkRoots);
		const uri = target?.kind === 'doc' ? target.node.uri : target?.kind === 'file' ? target.uri : undefined;
		if (!uri || !this.workspaceFolderOf(uri)) {
			throw new Error('It is not part of this wiki, so it is never loaded.');
		}
		const mimeType = imageTypeOf(uri.path);
		if (!mimeType) {
			throw new Error('It is not an image that can be shown.');
		}
		return { data: new Uint8Array(await this.workspace.fs.readFile(uri)), mimeType };
	}

	/**
	 * Resolves the target of a webview right-click command.
	 *
	 * The context can come from page content, so a `uri` is accepted only when it names a wiki page,
	 * and a link written in a page only when that page is in the wiki and the link stays inside a
	 * workspace folder.
	 *
	 * @param raw The command's argument: the `data-vscode-context` of the element right-clicked
	 * @returns The wiki page or workspace file it names, or undefined for an external link, no target,
	 * or a target outside the workspace
	 */
	async resolveContextUri(raw: unknown): Promise<vscode.Uri | undefined> {
		const context = parseReaderContext(raw);
		if (context?.uri !== undefined) {
			return (await this.findDoc(context.uri))?.uri;
		}
		if (context?.href === undefined || context.fromUri === undefined) {
			return undefined;
		}
		const target = await this.resolveLink(context.href, context.fromUri);
		if (target?.kind === 'doc') {
			return target.node.uri;
		}
		return target?.kind === 'file' && this.workspaceFolderOf(target.uri) ? target.uri : undefined;
	}

	/**
	 * Resolves a link clicked in a page and opens it: a wiki page in the Docs Reader (here or in a new tab),
	 * an external URL in the browser, and any other workspace file in its editor.
	 *
	 * @param tab The tab the link was clicked in
	 * @param href The `href` as written
	 * @param fromUri The page the link is on
	 * @param newTab Whether a wiki page should open in another tab
	 */
	async openLink(tab: DocsReaderTab, href: string, fromUri: string, newTab: boolean): Promise<void> {
		const target = await this.resolveLink(href, fromUri);
		switch (target?.kind) {
			case 'external':
				await this.openExternal(target.url, newTab);
				return;
			case 'doc':
				if (newTab) {
					this.open(target.node.uri, { newTab: true });
				} else {
					tab.post({ type: 'goto', uri: target.node.uri.toString(), fragment: target.fragment, fromUri });
				}
				return;
			case 'file':
				// The reader may have moved on or closed the tab while the tree loaded, and a file takes the focus.
				if (tab.currentUri !== fromUri) {
					return;
				}
				if (this.workspace.external?.repository) {
					await this.openExternal(target.uri.toString(), newTab);
				} else if (await this.confirmFile(target.uri)) {
					await vscode.commands.executeCommand('vscode.open', target.uri);
				}
				return;
		}
	}

	/**
	 * Opens the file behind a page, or another file a page links to: in VS Code, or on github.com for a
	 * repository, which has no file here to open.
	 *
	 * @param uri The file
	 * @param mode Whether to open it for reading or editing
	 */
	async openOriginal(uri: vscode.Uri, mode: 'preview' | 'editor'): Promise<void> {
		if (this.workspace.external?.repository) {
			await this.openExternal(uri.toString(), false);
		} else if (await this.confirmFile(uri)) {
			(mode === 'editor' ? openInEditor : openInPreview)(uri);
		}
	}

	/** Asks before a file of an external wiki opens outside the Docs Reader; the workspace's own open at once. */
	private async confirmFile(uri: vscode.Uri): Promise<boolean> {
		return !this.workspace.external || confirmLink(uri.toString());
	}

	/**
	 * Opens an external link.
	 *
	 * Without `integrated` the link goes to `env.openExternal`, VS Code's own handling of external
	 * links, which is normally the default browser. With `integrated` it opens in a new tab of VS Code's
	 * integrated browser, else the Simple Browser where that is all there is, else the default browser.
	 * Only web pages can open inside VS Code, so `mailto:` and the like always go to `env.openExternal`.
	 * From an external wiki the reader is asked first, and what opens is the address they were shown,
	 * without any user name or password it held.
	 *
	 * @param url The link
	 * @param integrated Whether to open inside VS Code
	 */
	async openExternal(url: string, integrated: boolean): Promise<void> {
		const { external } = this.workspace;
		if (external && !URL.canParse(url)) {
			return;
		}
		const address = external ? withoutLogin(url) : url;
		let uri: vscode.Uri;
		try {
			uri = vscode.Uri.parse(address, true);
		} catch {
			return;
		}
		const browsable = BROWSABLE_SCHEMES.has(uri.scheme);
		// VS Code decodes a `Uri` as it opens it, which can change where it leads, so a confirmed web address
		// is passed on as text. Other schemes open only as a `Uri`, so the decoded form is the one shown.
		const shown = browsable ? address : encodeURI(uri.toString(true));
		if (!OPENABLE_SCHEMES.has(uri.scheme) || (external && !(await confirmLink(shown)))) {
			return;
		}

		if (integrated && browsable) {
			const commands = await vscode.commands.getCommands(true);
			if (commands.includes(INTEGRATED_BROWSER_COMMAND)) {
				await vscode.commands.executeCommand(INTEGRATED_BROWSER_COMMAND, {
					url: external ? address : uri.toString(true),
				});
				return;
			}
			if (commands.includes(SIMPLE_BROWSER_COMMAND)) {
				await vscode.commands.executeCommand(SIMPLE_BROWSER_COMMAND, external ? address : uri, {
					viewColumn: vscode.ViewColumn.Active,
					preserveFocus: false,
				});
				return;
			}
		}

		if (external && browsable) {
			await vscode.commands.executeCommand('vscode.open', address);
			return;
		}
		await vscode.env.openExternal(uri);
	}

	/**
	 * Builds the settings a tab renders.
	 *
	 * @param webview The tab's webview, which converts workspace URIs to ones it may load
	 * @returns The name shown, theme, custom stylesheets, search shortcut, external source, and the logo once found
	 */
	readerInfo(webview: vscode.Webview): ReaderInfo {
		const { external } = this.workspace;
		const config = this.workspace.getConfiguration?.('workspaceWiki');
		const theme = config?.get('docsReader.theme');
		const customCss = config?.get('docsReader.customCss');
		const root = external ? undefined : this.folders[0]?.uri;

		// Even a path from the user's own settings names a file the workspace supplies.
		const stylesheets = vscode.workspace.isTrusted && root && Array.isArray(customCss) ? customCss : [];
		return {
			name: this.readerName(),
			theme: READER_THEMES.includes(theme) ? theme : 'vscode',
			customCss: stylesheets
				.map((path) => (root && typeof path === 'string' ? resolveSettingPath(root, path) : undefined))
				.filter((uri): uri is vscode.Uri => uri !== undefined)
				.map((uri) => webview.asWebviewUri(uri).toString()),
			searchShortcut: config?.get('docsReader.searchShortcut') !== false,
			logoSrc: this.logo ? webview.asWebviewUri(this.logo).toString() : undefined,
			...(external && {
				external: { id: this.folders[0].uri.toString(), repository: external.repository },
			}),
		};
	}

	/**
	 * The name shown in the header: the workspace's own name, else its first folder's, or the external source's.
	 *
	 * @returns The name
	 */
	readerName(): string {
		if (this.workspace.external) {
			return this.workspace.external.name;
		}
		const folder = this.folders[0] ? getFileName(this.folders[0].uri.path) : '';
		return vscode.workspace.name || folder || 'Workspace Wiki';
	}

	/**
	 * Finds the workspace folder holding a URI.
	 *
	 * @param uri The URI to place
	 * @returns The deepest workspace folder containing it, or undefined
	 */
	workspaceFolderOf(uri: vscode.Uri): vscode.Uri | undefined {
		return containingFolder(uri, this.folders);
	}

	/** Closes every tab and stops following the tree. */
	dispose(): void {
		this.sourceListener.dispose();
		for (const tab of [...this.tabs]) {
			tab.panel.dispose();
		}
		this.tabs.clear();
	}

	private get folders(): readonly { uri: vscode.Uri }[] {
		return this.workspace.workspaceFolders ?? [];
	}

	/** The folders a link starting with `/` is relative to. */
	private get linkRoots(): readonly { uri: vscode.Uri }[] {
		const linkRoot = this.workspace.external?.linkRoot;
		return linkRoot ? [{ uri: linkRoot }] : this.folders;
	}

	/**
	 * Resolves a link written in a wiki page, keeping only targets the host may open: wiki pages,
	 * external links, and files inside a workspace folder.
	 *
	 * @param href The `href` as written
	 * @param fromUri `uri.toString()` of the page the link is on, which must be a wiki page
	 * @returns Where the link leads, or undefined when it leads outside the workspace or comes from
	 * a page that is not in the wiki
	 */
	private async resolveLink(href: string, fromUri: string): Promise<LinkTarget | undefined> {
		const from = await this.findDoc(fromUri);
		if (!from) {
			return undefined;
		}
		let target = resolveDocLink(href, from.uri, this.source.files, this.linkRoots);
		if (target.kind === 'file' && !this.source.complete) {
			// It may be a page the tree has not reached yet.
			await this.getTree();
			target = resolveDocLink(href, from.uri, this.source.files, this.linkRoots);
		}
		if (this.workspace.external?.repository) {
			// Its other files are pages of github.com, opened like any external link.
			return target;
		}
		return target.kind === 'file' && !this.workspaceFolderOf(target.uri) ? undefined : target;
	}

	/** Forgets a closed tab and the page it was on, and with the last one the search text it was holding. */
	private closeTab(tab: DocsReaderTab): void {
		this.tabs.delete(tab);
		tab.currentUri = undefined;
		if (this.tabs.size === 0) {
			this.searchIndex.clear();
			this.onEmpty?.();
		}
	}

	/**
	 * Finds the only README at the top of a single-folder workspace, so the home page can show before the
	 * tree is loaded.
	 *
	 * @returns Its `uri.toString()`, or undefined when the home page is the tree's to decide
	 */
	async findReadme(): Promise<string | undefined> {
		const [root, ...others] = this.folders;
		if (this.source.complete || !root || others.length > 0) {
			return undefined;
		}
		const { supportedExtensions, includeGlobs, excludeGlobs, showIgnoredFiles } = readSettings(this.workspace);
		let entries: [string, vscode.FileType][];
		try {
			entries = await this.workspace.fs.readDirectory(root.uri);
		} catch (error) {
			showFailure('list the workspace folder', error);
			return undefined;
		}
		// The type is a bit mask, since a link to a folder is both.
		const files = entries.filter(([, type]) => !(type & vscode.FileType.Directory));
		const [readme, ...rest] = files.map(([name]) => name).filter(isReadmeFile);
		if (
			!readme ||
			rest.length > 0 ||
			!matchesGlobPattern(`/${readme}`, buildPatterns(supportedExtensions, includeGlobs)) ||
			(!showIgnoredFiles && [readme, `/${readme}`].some((path) => matchesGlobPattern(path, excludeGlobs)))
		) {
			return undefined;
		}
		const uri = vscode.Uri.joinPath(root.uri, readme).toString();
		this.opened.add(uri);
		return uri;
	}

	/**
	 * Builds the node of a page the extension opened, which the tree does not hold.
	 *
	 * @param uri The page
	 * @returns Its node, or undefined when it is outside the workspace
	 */
	private async readOpened(uri: vscode.Uri): Promise<TreeNode | undefined> {
		if (!this.workspaceFolderOf(uri)) {
			return undefined;
		}
		const acronyms = this.workspace.getConfiguration?.('workspaceWiki').get('acronymCasing') || [];
		const known = await readExternalFrontMatter(this.workspace, [uri]);
		const [node] = await buildTree([uri], undefined, acronyms, [uri], known);
		return { ...node, path: this.workspace.asRelativePath(uri, false) };
	}

	private onTreeChange(): void {
		if (this.tabs.size === 0) {
			return;
		}
		const state = this.treeState();
		for (const tab of this.tabs) {
			tab.post({ type: 'tree', ...state });
		}
		if (state.complete) {
			this.indexTree();
		}
	}

	/** Reads the current tree's documents for search, or for a repository, waits for one to need them. */
	private indexTree(): void {
		if (this.workspace.external?.repository) {
			this.indexed = false;
			void this.searchIndex.setFiles([]);
			return;
		}
		void this.buildIndex();
	}

	private async buildIndex(): Promise<void> {
		this.indexed = true;
		const started = performance.now();
		const files = [...this.source.files.values()];
		await this.searchIndex.setFiles(files, this.workspace.external?.repository ? MAX_REPOSITORY_SEARCH : undefined);
		this.log?.(`Read ${files.length} documents for search in ${Math.round(performance.now() - started)} ms.`);
	}

	private getBranding(): Promise<ReaderBranding> {
		if (this.workspace.external) {
			this.branding ??= Promise.resolve({});
		}
		if (!this.branding) {
			const configured = this.workspace.getConfiguration?.('workspaceWiki').get('docsReader.logo');
			this.branding = findReaderBranding(this.workspace, typeof configured === 'string' ? configured : '').catch(
				() => ({}),
			);
		}
		return this.branding;
	}

	/**
	 * Sends a tab its logo and sets its icon: the workspace's tab icon when it has one, otherwise the
	 * Workspace Wiki icon in its light- and dark-theme colours.
	 *
	 * @param tab The tab
	 */
	private async applyBranding(tab: DocsReaderTab): Promise<void> {
		const branding = this.getBranding();
		const { logo, tabIcon } = await branding;
		// A refresh may have replaced the logo, or the reader closed the tab, during the search for it.
		if (this.branding !== branding || !this.tabs.has(tab)) {
			return;
		}
		this.logo = logo;
		tab.post({ type: 'reader', reader: this.readerInfo(tab.panel.webview) });
		tab.panel.iconPath = tabIcon ?? {
			light: vscode.Uri.joinPath(this.extensionUri, 'media', 'icon-light.svg'),
			dark: vscode.Uri.joinPath(this.extensionUri, 'media', 'icon-dark.svg'),
		};
	}
}
