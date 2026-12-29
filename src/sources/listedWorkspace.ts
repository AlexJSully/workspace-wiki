import type { ExternalSourceInfo, WorkspaceLike } from '@types';
import { expandAllBraces, matchesGlobPattern, splitFirstBrace } from '@utils';
import * as vscode from 'vscode';

/** Bytes read of one file at most. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** The files a source holds. */
export interface Listing {
	/** Each file's size in bytes where the source gives one, by its path from the source's root. */
	files: ReadonlyMap<string, number | undefined>;
	/** What the listing leaves out, for the user, when it is not everything. */
	notice?: string;
	/** Reports whether the settings now show a folder they had left out. Absent when they had no part in it. */
	outdated?: () => boolean;
}

/** How a source is followed while it is opened. */
export interface OpenProgress {
	/** Aborted when the user cancels. */
	signal?: AbortSignal;
	/** Receives what is being done, for the user. */
	report?: (message: string) => void;
}

/** A repository or folder the Docs Reader can show. */
export interface ExternalSource extends ExternalSourceInfo {
	/** The root every file's URI is under. */
	root: vscode.Uri;
	/** Lists the files again. */
	list(): Promise<Listing>;
	/** Reads a listed file, by its path from the root. */
	read(path: string): Promise<Uint8Array>;
}

/** The workspace API over an {@link ExternalSource}. */
export interface ListedWorkspace extends WorkspaceLike {
	/** The source this is the workspace API of. */
	external: ExternalSource;
	/** Makes the next search or read list the source again; when that fails, the listing before it is kept. */
	relist(): void;
	/** Lists the source again only when its listing is {@link Listing.outdated}. */
	relistIfOutdated(): void;
}

/**
 * Reads a glob the way `findFiles` does: from the root, unless it starts with `**\/`.
 *
 * @param glob The glob, or none
 * @returns Whether a path from the root matches; nothing matches when there is no glob
 */
function globMatcher(glob: vscode.GlobPattern | null | undefined): (path: string) => boolean {
	const text = (typeof glob === 'string' ? glob : glob?.pattern) ?? '';
	// The scanner joins its excludes into one `{a,b}`; split first, one too large to expand leaves the others.
	const split = splitFirstBrace(text) ?? [text];
	// Text around the group would be repeated by every part, so a glob that grows is not a join.
	const isJoin = split.reduce((length, part) => length + part.length, 0) <= text.length;
	const patterns = expandAllBraces(isJoin ? split : [text]).filter(Boolean);
	const anywhere = patterns.filter((pattern) => pattern.startsWith('**/'));
	const fromRoot = patterns
		.filter((pattern) => !pattern.startsWith('**/'))
		.map((pattern) => `/${pattern.replace(/^\//, '')}`);
	return (path) => matchesGlobPattern(`/${path}`, anywhere) || matchesGlobPattern(path, fromRoot);
}

/**
 * Creates the error a missing file gives, with the code the file system API uses for it.
 *
 * @param uri The file
 * @returns The error
 */
function notFound(uri: vscode.Uri): Error {
	return Object.assign(new Error(`${uri.path} is not among the files that can be shown.`), { code: 'FileNotFound' });
}

/**
 * Presents a source's listing as a workspace, so the scanner, the tree, and the Docs Reader read it like any
 * other. Only listed files can be read, whatever a page asks for.
 *
 * @param source The source
 * @param listing Its files, already listed
 * @returns The workspace
 */
export function createListedWorkspace(source: ExternalSource, listing: Listing): ListedWorkspace {
	const { root } = source;
	const base = `${root.path.replace(/\/$/, '')}/`;
	let latest = listing;
	let current = Promise.resolve(listing);
	let stale = false;

	const keep = (listing: Promise<Listing>) => {
		current = listing;
		listing.then(
			(listed) => {
				latest = listed;
			},
			() => {
				// Whoever waits for the files receives the failure; the ones listed before stay readable.
				if (current === listing) {
					current = Promise.resolve(latest);
				}
			},
		);
	};
	const files = async () => {
		if (stale) {
			stale = false;
			keep(source.list());
		}
		return (await current).files;
	};
	const pathOf = (uri: vscode.Uri) =>
		uri.scheme === root.scheme && uri.authority === root.authority && uri.path.startsWith(base)
			? uri.path.slice(base.length)
			: undefined;

	return {
		external: source,
		relist: () => {
			stale = true;
		},
		relistIfOutdated: () => {
			if (!stale) {
				keep(current.then((listed) => (listed.outdated?.() ? source.list() : listed)));
			}
		},
		workspaceFolders: [{ uri: root }],
		getConfiguration: (section) => vscode.workspace.getConfiguration(section),
		findFiles: async (include, exclude) => {
			const included = globMatcher(include);
			const excluded = globMatcher(exclude);
			// An excluded folder hides all it holds.
			const isHidden = (path: string) =>
				path.split('/').some((_, i, segments) => excluded(segments.slice(0, i + 1).join('/')));
			const found = [...(await files()).keys()].filter((path) => included(path) && !isHidden(path));
			return found.map((path) => vscode.Uri.joinPath(root, path));
		},
		asRelativePath: (target) => {
			const uri = typeof target === 'string' ? root.with({ path: target }) : target;
			return pathOf(uri) ?? uri.path;
		},
		fs: {
			readFile: async (uri) => {
				const path = pathOf(uri);
				const listed = await files();
				if (path === undefined || !listed.has(path)) {
					throw notFound(uri);
				}
				if ((listed.get(path) ?? 0) > MAX_FILE_BYTES) {
					throw new Error('It is larger than the 10 MB that is read.');
				}
				return source.read(path);
			},
			readDirectory: async (uri) => {
				const folder = uri.toString() === root.toString() ? '' : `${pathOf(uri)}/`;
				const entries = new Map<string, vscode.FileType>();
				for (const path of (await files()).keys()) {
					if (path.startsWith(folder)) {
						const [name, ...below] = path.slice(folder.length).split('/');
						entries.set(name, below.length > 0 ? vscode.FileType.Directory : vscode.FileType.File);
					}
				}
				return [...entries];
			},
		},
	};
}
