import { flattenFiles } from '@docsReader/webview/helpers';
import type { TreeNode, WorkspaceLike } from '@types';
import * as vscode from 'vscode';
import { loadWikiTree } from './loadWikiTree';

/** The wiki tree, loaded once for the sidebar and every Docs Reader tab, and kept until {@link refresh}. */
export class WikiTreeSource {
	/** The page being opened, whose folder is loaded before the others. */
	target: vscode.Uri | undefined;
	/** The tree's roots as loaded so far. A refresh keeps the old ones until as many, or all, are loaded again. */
	tree: TreeNode[] = [];
	/** The documents the current load has reached, by `uri.toString()`. */
	files: ReadonlyMap<string, TreeNode> = new Map();
	/** Whether {@link tree} holds every document. */
	complete = false;
	private readonly changed = new vscode.EventEmitter<void>();
	/** Fires each time {@link tree} is replaced. */
	readonly onDidChange = this.changed.event;
	private loading: Promise<TreeNode[]> | undefined;

	/**
	 * @param workspace The workspace API used to discover and read documents
	 * @param log Receives how long each phase of a load took
	 */
	constructor(
		private readonly workspace: WorkspaceLike,
		private readonly log?: (message: string) => void,
	) {}

	/**
	 * Waits for the complete tree, loading it unless it is loaded or loading.
	 *
	 * @returns The tree's roots
	 */
	load(): Promise<TreeNode[]> {
		if (!this.loading) {
			const loading: Promise<TreeNode[]> = loadWikiTree(this.workspace, {
				target: () => this.target,
				onBatch: (tree) => {
					if (this.loading === loading) {
						this.publish(tree, false);
					}
				},
				log: this.log,
			}).then(
				(tree) => {
					// A refresh during the load started a newer one, whose tree is the one to wait for.
					if (this.loading !== loading) {
						return this.load();
					}
					this.publish(tree, true);
					return tree;
				},
				(error) => {
					if (this.loading !== loading) {
						return this.load();
					}
					// Forgotten, so the next call scans again rather than repeating this failure.
					this.loading = undefined;
					throw error;
				},
			);
			this.loading = loading;
		}
		return this.loading;
	}

	/** Marks the tree as out of date, so the next {@link load} scans the workspace again. */
	refresh(): void {
		this.loading = undefined;
		this.files = new Map();
		this.complete = false;
	}

	private publish(tree: TreeNode[], complete: boolean): void {
		const files = flattenFiles(tree);
		this.files = new Map(files.map((node) => [node.uri.toString(), node]));
		this.complete = complete;
		if (complete || files.length >= flattenFiles(this.tree).length) {
			this.tree = tree;
			this.changed.fire();
		}
	}
}
