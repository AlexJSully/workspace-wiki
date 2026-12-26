import { buildPatterns, readSettings } from '@scanner';
import { buildTree } from '@tree/buildTree';
import { WikiTreeSource } from '@tree/wikiTreeSource';
import type { TreeNode, WorkspaceLike } from '@types';
import { getFileName, isReadmeFile, matchesGlobPattern, resolveSettingPath } from '@utils';
import * as vscode from 'vscode';
import { type SiteBranding, findSiteBranding } from './branding';
import { type LinkTarget, containingFolder, resolveDocLink } from './links';
import { parseSiteContext, toSiteNode } from './messages';
import {
	EXTERNAL_SCHEMES,
	SITE_VIEW_TYPE,
	type SiteInfo,
	type SiteNode,
	type SiteRoute,
	type SiteTheme,
} from './protocol';
import { SearchIndex } from './search';
import { WikiSiteTab, showFailure } from './siteTab';

/** Themes the `workspaceWiki.site.theme` setting accepts. */
const SITE_THEMES: readonly SiteTheme[] = ['vscode', 'paper', 'slate', 'lagoon'];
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

/** Options for {@link WikiSiteManager.open}. */
export interface OpenSiteOptions {
	/** Open another tab rather than revealing the existing one. */
	newTab?: boolean;
	/** Editor group to open in; the active group by default. */
	viewColumn?: vscode.ViewColumn;
}

/**
 * Owns every Wiki Site tab: the shared tree, the search index, and the site settings they render.
 *
 * The tree comes from the same {@link WikiTreeSource} the sidebar uses, so the site always shows the
 * documents, order, and titles the sidebar does. Tabs open before it is complete and grow with it.
 *
 * Every URI the webview can make the host act on, through a message or a right-click command, is
 * checked here: a page must be in the wiki tree, or have been opened by the extension itself while the
 * tree loaded, and any other file must sit inside a workspace folder.
 */
export class WikiSiteManager implements vscode.Disposable {
	private readonly tabs = new Set<WikiSiteTab>();
	/** Pages the extension itself opened while the tree loaded, by `uri.toString()`; served until the tree is reloaded. */
	private readonly opened = new Set<string>();
	private branding: Promise<SiteBranding> | undefined;
	/** The load the newest {@link refresh} started. */
	private refreshing: Promise<TreeNode[]> | undefined;
	private logo: vscode.Uri | undefined;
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
	 * Opens the site, or reveals the tab already open.
	 *
	 * @param target A page to show; when omitted, a new tab shows the home page and an open one stays as it is
	 * @param options Whether to open another tab, and in which editor group
	 * @returns The tab showing the site
	 */
	open(target?: vscode.Uri, options: OpenSiteOptions = {}): WikiSiteTab {
		const route: SiteRoute | undefined = target ? { kind: 'page', uri: target.toString() } : undefined;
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
			SITE_VIEW_TYPE,
			this.siteName(),
			options.viewColumn ?? vscode.ViewColumn.Active,
			{
				enableScripts: true,
				enableFindWidget: true,
				localResourceRoots: [
					vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
					vscode.Uri.joinPath(this.extensionUri, 'media'),
					...this.folders.map((folder) => folder.uri),
				],
			},
		);

		const tab = new WikiSiteTab(this, panel, route);
		this.tabs.add(tab);
		panel.onDidDispose(() => this.closeTab(tab));
		void this.applyBranding(tab);
		if (this.source.complete) {
			if (this.tabs.size === 1) {
				void this.buildIndex();
			}
		} else {
			this.getTree().catch((error) => showFailure('load the wiki', error));
		}
		return tab;
	}

	/** The open tabs. */
	get openTabs(): readonly WikiSiteTab[] {
		return [...this.tabs];
	}

	/**
	 * Loads the tree, logo, and search text again, and re-sends every tab its site once the tree is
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
	 * Keeps the site current after a document is saved: its search text is re-read and any tab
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
	treeState(): { tree: SiteNode[]; complete: boolean } {
		return { tree: this.source.tree.map(toSiteNode), complete: this.source.complete };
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
		return this.source.complete && this.searchIndex.ready;
	}

	/**
	 * Searches the wiki.
	 *
	 * @param query The user's query
	 * @returns Ranked results
	 */
	async search(query: string) {
		await this.getTree();
		return this.searchIndex.search(query);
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
		const context = parseSiteContext(raw);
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
		return target?.kind === 'file' ? target.uri : undefined;
	}

	/**
	 * Resolves a link clicked in a page and opens it: a wiki page in the site (here or in a new tab),
	 * an external URL in the browser, and any other workspace file in its editor.
	 *
	 * @param tab The tab the link was clicked in
	 * @param href The `href` as written
	 * @param fromUri The page the link is on
	 * @param newTab Whether a wiki page should open in another tab
	 */
	async openLink(tab: WikiSiteTab, href: string, fromUri: string, newTab: boolean): Promise<void> {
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
				if (tab.currentUri === fromUri) {
					await vscode.commands.executeCommand('vscode.open', target.uri);
				}
				return;
		}
	}

	/**
	 * Opens an external link.
	 *
	 * Without `integrated` the link goes to `env.openExternal`, VS Code's own handling of external
	 * links, which is normally the default browser. With `integrated` it opens in a new tab of VS Code's
	 * integrated browser, else the Simple Browser where that is all there is, else the default browser.
	 * Only web pages can open inside VS Code, so `mailto:` and the like always go to `env.openExternal`.
	 *
	 * @param url The link
	 * @param integrated Whether to open inside VS Code
	 */
	async openExternal(url: string, integrated: boolean): Promise<void> {
		let uri: vscode.Uri;
		try {
			uri = vscode.Uri.parse(url, true);
		} catch {
			return;
		}
		if (!OPENABLE_SCHEMES.has(uri.scheme)) {
			return;
		}

		if (integrated && BROWSABLE_SCHEMES.has(uri.scheme)) {
			const commands = await vscode.commands.getCommands(true);
			if (commands.includes(INTEGRATED_BROWSER_COMMAND)) {
				await vscode.commands.executeCommand(INTEGRATED_BROWSER_COMMAND, { url: uri.toString(true) });
				return;
			}
			if (commands.includes(SIMPLE_BROWSER_COMMAND)) {
				await vscode.commands.executeCommand(SIMPLE_BROWSER_COMMAND, uri, {
					viewColumn: vscode.ViewColumn.Active,
					preserveFocus: false,
				});
				return;
			}
		}

		await vscode.env.openExternal(uri);
	}

	/**
	 * Builds the site settings for a tab.
	 *
	 * @param webview The tab's webview, which converts workspace URIs to ones it may load
	 * @returns The site name, theme, custom stylesheets, and the logo once it is found
	 */
	siteInfo(webview: vscode.Webview): SiteInfo {
		const config = this.workspace.getConfiguration?.('workspaceWiki');
		const theme = config?.get('site.theme');
		const customCss = config?.get('site.customCss');
		const root = this.folders[0]?.uri;

		const stylesheets = root && Array.isArray(customCss) ? customCss : [];
		return {
			name: this.siteName(),
			theme: SITE_THEMES.includes(theme) ? theme : 'vscode',
			customCss: stylesheets
				.map((path) => (root && typeof path === 'string' ? resolveSettingPath(root, path) : undefined))
				.filter((uri): uri is vscode.Uri => uri !== undefined)
				.map((uri) => webview.asWebviewUri(uri).toString()),
			logoSrc: this.logo ? webview.asWebviewUri(this.logo).toString() : undefined,
		};
	}

	/**
	 * The name shown in the header: the workspace's own name, else its first folder's.
	 *
	 * @returns The site name
	 */
	siteName(): string {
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
		let target = resolveDocLink(href, from.uri, this.source.files, this.folders);
		if (target.kind === 'file' && !this.source.complete) {
			// It may be a page the tree has not reached yet.
			await this.getTree();
			target = resolveDocLink(href, from.uri, this.source.files, this.folders);
		}
		return target.kind === 'file' && !this.workspaceFolderOf(target.uri) ? undefined : target;
	}

	/** Forgets a closed tab and the page it was on, and with the last one the search text it was holding. */
	private closeTab(tab: WikiSiteTab): void {
		this.tabs.delete(tab);
		tab.currentUri = undefined;
		if (this.tabs.size === 0) {
			void this.searchIndex.setFiles([]);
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
		const [node] = await buildTree([uri], undefined, acronyms);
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
			void this.buildIndex();
		}
	}

	private async buildIndex(): Promise<void> {
		const started = performance.now();
		const files = [...this.source.files.values()];
		await this.searchIndex.setFiles(files);
		this.log?.(`Read ${files.length} documents for search in ${Math.round(performance.now() - started)} ms.`);
	}

	private getBranding(): Promise<SiteBranding> {
		if (!this.branding) {
			const configured = this.workspace.getConfiguration?.('workspaceWiki').get('site.logo');
			this.branding = findSiteBranding(this.workspace, typeof configured === 'string' ? configured : '').catch(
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
	private async applyBranding(tab: WikiSiteTab): Promise<void> {
		const branding = this.getBranding();
		const { logo, tabIcon } = await branding;
		// A refresh may have replaced the logo, or the reader closed the tab, during the search for it.
		if (this.branding !== branding || !this.tabs.has(tab)) {
			return;
		}
		this.logo = logo;
		tab.post({ type: 'site', site: this.siteInfo(tab.panel.webview) });
		tab.panel.iconPath = tabIcon ?? {
			light: vscode.Uri.joinPath(this.extensionUri, 'media', 'icon-light.svg'),
			dark: vscode.Uri.joinPath(this.extensionUri, 'media', 'icon-dark.svg'),
		};
	}
}
