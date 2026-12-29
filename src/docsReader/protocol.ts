/**
 * Messages exchanged between the extension host and the Docs Reader webview, and the few constants
 * both sides apply to them.
 *
 * Free of runtime imports, so both the host bundle and the webview bundle import it without pulling
 * in the other side's code. Everything crossing the boundary is JSON: URIs travel as `uri.toString()`
 * strings.
 */

/** View type of the Docs Reader webview panel, also the `webviewId` its context menus match on. */
export const READER_VIEW_TYPE = 'workspaceWiki.docsReader';

/**
 * URI schemes a link opens outside VS Code, in the default browser or mail client. The webview
 * classifies links with it and the host refuses to open any other scheme externally.
 */
export const EXTERNAL_SCHEMES: readonly string[] = ['http', 'https', 'mailto', 'tel', 'ftp'];

/** Images a page of an external source loads at most. */
export const MAX_PAGE_MEDIA = 100;

/** Built-in look of the Docs Reader. `vscode` follows the active colour theme; the others are fixed palettes. */
export type ReaderTheme = 'vscode' | 'paper' | 'slate' | 'lagoon';

/** How a page's content is presented. */
export type PageKind = 'markdown' | 'html' | 'code' | 'image' | 'binary';

/** A wiki tree node in JSON form: `TreeNode` with its URI serialized. */
export interface ReaderNode {
	/** Whether the node is a document or a folder. */
	type: 'file' | 'folder';
	/** The file or folder name on disk. */
	name: string;
	/** The display title, the same one the sidebar shows. */
	title: string;
	/** Path relative to the tree's common base. */
	path: string;
	/** `uri.toString()`, the node's identity. */
	uri: string;
	/** The front matter description, shown as the nav link's tooltip and on the landing page. */
	description?: string;
	/** Set when the file is an index file, which a folder link lands on when the folder has no README. */
	isIndex?: boolean;
	/** Set when the file is a README; a top-level README is the home page. */
	isReadme?: boolean;
	/** The folder's child nodes, in sidebar order; absent on files. */
	children?: ReaderNode[];
}

/** Presentation settings that apply to every page of the Docs Reader. */
export interface ReaderInfo {
	/** The workspace name shown in the header. */
	name: string;
	/** Webview-loadable URI of the workspace's logo, when one was found or configured. */
	logoSrc?: string;
	/** The built-in look to apply; `vscode` when the setting is unset or not a known theme. */
	theme: ReaderTheme;
	/** Webview-loadable URIs of user stylesheets, applied after the theme. */
	customCss: string[];
	/** Whether `/` moves to the search field; a reader who dictates or mistypes can turn it off. */
	searchShortcut: boolean;
	/** Set when the Docs Reader shows a repository or folder other than the workspace. */
	external?: {
		/** Names this source in the context right-click commands receive. */
		id: string;
		/** Whether it is a GitHub repository rather than a folder. */
		repository: boolean;
	};
}

/** What the Docs Reader is showing. */
export type ReaderRoute =
	{ kind: 'home' } | { kind: 'page'; uri: string; fragment?: string } | { kind: 'search'; query: string };

/** One rendered document. */
export interface PageData {
	/** `uri.toString()` of the document, the page's identity. */
	uri: string;
	/** The display title, the same one the sidebar shows. */
	title: string;
	/** Path relative to the tree's common base, shown under the title. */
	path: string;
	/** How the webview presents the page. */
	kind: PageKind;
	/** Document text; absent for images and binaries. Front matter is already removed from Markdown. */
	content?: string;
	/** highlight.js language hint for code pages: the extension, or the bare file name (`makefile`). */
	language?: string;
	/** Webview URI of the document's folder, which relative image paths resolve against. */
	resourceBase: string;
	/** Webview URI of the document's workspace folder, which root-relative (`/…`) image paths resolve against. */
	rootBase: string;
	/**
	 * What an image page shows: the file's webview URI, which the webview loads directly, or for an
	 * external source its path from the page's folder, which the webview asks the host for.
	 */
	fileSrc?: string;
	/** Set for a page of an external source, whose media waits for a click and whose links are not live. */
	external?: boolean;
	/** Set when the file was larger than the render limit and only its start is shown. */
	truncated?: boolean;
	/** The front matter description, shown beneath the title. */
	description?: string;
}

/** One search hit. Plain text only: the webview builds the highlighting from `ranges`. */
export interface SearchResult {
	/** `uri.toString()` of the matching page. */
	uri: string;
	/** The page's display title. */
	title: string;
	/** The page's path relative to the tree's common base. */
	path: string;
	/** A plain-text excerpt around the first match, with `…` where it was cut. */
	snippet: string;
	/** `[start, end)` offsets into `snippet` of each matched term. */
	ranges: [number, number][];
}

/**
 * Messages the host sends to the webview. `init` carries the part of the tree loaded so far, and each
 * `tree` replaces it until one is `complete`. Until then, `home` names the page the home route
 * shows. A `goto` answering a link carries the page the link was on. Each image asked for with
 * `loadMedia` is answered with one `media`, holding its bytes or why there are none. `unread` counts the
 * pages a search covered by title and path only.
 */
export type HostToView =
	| { type: 'init'; reader: ReaderInfo; tree: ReaderNode[]; complete: boolean; home?: string; route?: ReaderRoute }
	| { type: 'tree'; tree: ReaderNode[]; complete: boolean }
	| { type: 'reader'; reader: ReaderInfo }
	| { type: 'page'; page: PageData; fragment?: string }
	| { type: 'pageError'; uri: string; message: string }
	| { type: 'goto'; uri: string; fragment?: string; fromUri?: string }
	| { type: 'searchPending'; query: string }
	| { type: 'searchResults'; query: string; results: SearchResult[]; unread?: number }
	| { type: 'media'; uri: string; src: string; data: Uint8Array<ArrayBuffer>; mimeType: string }
	| { type: 'media'; uri: string; src: string; error: string };

/** Messages the webview sends to the host. */
export type ViewToHost =
	| { type: 'ready' }
	| { type: 'navigate'; uri: string; fragment?: string }
	| { type: 'title'; title: string }
	/** The home route shows no page: the landing page, or the wait for one. */
	| { type: 'landing' }
	| { type: 'openLink'; href: string; fromUri: string; newTab: boolean }
	| { type: 'openExternal'; url: string; integrated: boolean }
	| { type: 'openOriginal'; uri: string; mode: 'preview' | 'editor' }
	| { type: 'openInNewTab'; uri: string }
	/** The reader chose to load the images of an external page, given as written in it. */
	| { type: 'loadMedia'; uri: string; sources: string[] }
	| { type: 'search'; query: string };

/**
 * Data a webview element carries in `data-vscode-context`, which VS Code hands to the
 * `webview/context` menu commands. A document link written in a page carries its raw `href` and the
 * page it sits on rather than a resolved URI, so the host resolves it exactly as a click would.
 */
export interface ReaderContextData {
	/** `doc` for a wiki page or a link written in a page, `external` for a web or mail link; the `webview/context` menu entries in `package.json` match on it. */
	webviewSection?: 'doc' | 'external';
	/** `uri.toString()` of a wiki page, set on nav, suggestion, landing, and result links. */
	uri?: string;
	/** The link's `href` as written, set on links inside a page. */
	href?: string;
	/** `uri.toString()` of the page a link written inside a page sits on. */
	fromUri?: string;
	/** The external source the Docs Reader shows; absent for the workspace's. */
	reader?: string;
	/** Set so the menu shows only the Docs Reader's commands, not the webview's default Cut, Copy, and Paste. */
	preventDefaultContextMenuItems?: boolean;
}
