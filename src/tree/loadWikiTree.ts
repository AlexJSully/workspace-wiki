import { scanWorkspaceDocs } from '@scanner';
import { flattenFiles } from '@site/webview/helpers';
import type { TreeNode, WorkspaceLike } from '@types';
import { type FrontMatterData, getFileName, isReadmeFile } from '@utils';
import * as vscode from 'vscode';
import { buildTree } from './buildTree';

/**
 * Context key naming every file in the wiki, as an object keyed by `uri.toString()`. The Explorer and
 * editor-tab menus in `package.json` test `resource in workspaceWiki.indexedFiles` to offer
 * **Open in Wiki Site** only for those files.
 */
export const INDEXED_FILES_CONTEXT = 'workspaceWiki.indexedFiles';

/** Documents in the first batch; each batch after it is twice as large. */
const FIRST_BATCH = 50;

/** Options for {@link loadWikiTree}. */
export interface LoadWikiTreeOptions {
	/** The page being opened, whose folder is read next; asked for before each batch. */
	target?: () => vscode.Uri | undefined;
	/** Called with a larger part of the tree each time, before the load is complete. */
	onBatch?: (tree: TreeNode[]) => void;
	/** Receives how long each phase took. */
	log?: (message: string) => void;
}

/**
 * Orders documents for reading: the target's folder, then READMEs, then the rest, shallowest first.
 *
 * @param uris The documents
 * @param target The page being opened, if any
 * @returns The documents in reading order
 */
function inReadingOrder(uris: vscode.Uri[], target: vscode.Uri | undefined): vscode.Uri[] {
	const folderOf = (uri: vscode.Uri) => uri.path.slice(0, uri.path.lastIndexOf('/'));
	const rank = (uri: vscode.Uri): number => {
		if (target && folderOf(uri) === folderOf(target)) {
			return 0;
		}
		const depth = uri.path.split('/').length;
		return isReadmeFile(getFileName(uri.path)) ? depth : depth + 1000;
	};
	const ranked = uris.map((uri) => ({ uri, rank: rank(uri) }));
	return ranked.sort((a, b) => a.rank - b.rank).map(({ uri }) => uri);
}

// A refresh can start a load while an older one is running; only the most recently started one
// publishes, so a slower, older scan cannot overwrite a newer file list.
let latestLoad = 0;

/**
 * Scans the workspace and builds the wiki tree using the `directorySort` and `acronymCasing` settings,
 * then publishes its files as the {@link INDEXED_FILES_CONTEXT} context key when no newer call has
 * started.
 *
 * The one route from settings to tree, so the sidebar and the wiki site cannot disagree on which
 * documents appear, their order, or their titles.
 *
 * @param workspace The workspace API used to discover and read documents
 * @param options What to read first, and where to send the tree as it grows
 * @returns Promise resolving to the root-level tree nodes
 */
export async function loadWikiTree(
	workspace: WorkspaceLike,
	{ target, onBatch, log }: LoadWikiTreeOptions = {},
): Promise<TreeNode[]> {
	const load = ++latestLoad;
	const started = performance.now();
	const uris = await scanWorkspaceDocs(workspace);
	log?.(`Found ${uris.length} documents in ${Math.round(performance.now() - started)} ms.`);

	let directorySort: 'files-first' | 'folders-first' | 'alphabetical' = 'files-first';
	let acronyms: string[] = [];
	if (workspace.getConfiguration) {
		const config = workspace.getConfiguration('workspaceWiki');
		directorySort = config.get('directorySort') || 'files-first';
		acronyms = config.get('acronymCasing') || [];
	}

	const frontMatter = new Map<string, FrontMatterData>();
	const batch = new Set<vscode.Uri>();
	for (let size = FIRST_BATCH; size < uris.length; size *= 2) {
		const unread = uris.filter((uri) => !batch.has(uri));
		const next = inReadingOrder(unread, target?.()).slice(0, size - batch.size);
		next.forEach((uri) => batch.add(uri));
		// Batches keep the scan's order, which decides between equal titles, so nothing swaps places later.
		const batchUris = uris.filter((uri) => batch.has(uri));
		onBatch?.(await buildTree(batchUris, directorySort, acronyms, uris, frontMatter));
	}

	const tree = await buildTree(uris, directorySort, acronyms, uris, frontMatter);
	log?.(`Loaded the tree in ${Math.round(performance.now() - started)} ms.`);

	if (load === latestLoad) {
		const indexedFiles = Object.fromEntries(flattenFiles(tree).map((node) => [node.uri.toString(), true]));
		void vscode.commands.executeCommand('setContext', INDEXED_FILES_CONTEXT, indexedFiles);
	}

	return tree;
}
