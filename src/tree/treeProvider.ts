import { DEFAULT_OPEN_WITH, validateOpenWith } from '@controllers';
import { TreeNode, WorkspaceLike } from '@types';
import { getFileExtension } from '@utils';
import * as vscode from 'vscode';
import { WikiTreeSource } from './wikiTreeSource';

/**
 * Supplies the Workspace Wiki view with tree items.
 *
 * Implements VS Code's `TreeDataProvider` contract over a {@link WikiTreeSource}. Each time the source's
 * tree is replaced, every node is reindexed by `uri.toString()` and VS Code asks for the root again;
 * expanding a folder reads from that already-built tree without touching the file system.
 */
export class WorkspaceWikiTreeProvider {
	private _onDidChangeTreeData: any;
	/** Event VS Code subscribes to; fired when the tree is replaced, and by `refresh()` to request a rebuild. */
	readonly onDidChangeTreeData: any;
	private workspace: WorkspaceLike;
	private TreeItem: any;
	private CollapsibleState: any;
	/** Nodes keyed by `uri.toString()`, the only stable identity across file system providers. */
	private nodeMap: Map<string, TreeNode> = new Map();
	private readonly sourceListener: vscode.Disposable;

	/**
	 * @param workspace The workspace API used to discover and read documents
	 * @param TreeItem The `vscode.TreeItem` constructor
	 * @param CollapsibleState The `vscode.TreeItemCollapsibleState` enum
	 * @param EventEmitter The `vscode.EventEmitter` constructor
	 * @param source The tree to show; the extension shares one with the Wiki Site
	 */
	constructor(
		workspace: WorkspaceLike,
		TreeItem: any,
		CollapsibleState: any,
		EventEmitter: any,
		private readonly source: WikiTreeSource = new WikiTreeSource(workspace),
	) {
		this.workspace = workspace;
		this.TreeItem = TreeItem;
		this.CollapsibleState = CollapsibleState;
		this._onDidChangeTreeData = new EventEmitter();
		this.onDidChangeTreeData = this._onDidChangeTreeData.event;
		this.sourceListener = source.onDidChange(() => {
			this.nodeMap.clear();
			this.buildNodeMap(source.tree);
			this._onDidChangeTreeData.fire(undefined);
		});
	}

	/**
	 * Returns the tree items to display under an element, or the root tree when no element is given.
	 *
	 * @param element The parent tree item, or undefined for the root level
	 * @returns Promise resolving to the child tree items; at the root, once the source has some
	 */
	async getChildren(element?: any): Promise<any[]> {
		if (element && (element as any).treeNode) {
			// Return children of the specified element
			const node = (element as any).treeNode as TreeNode;
			return (node.children || []).map((child) => this.createTreeItem(child));
		}

		// Root level - wait for the first documents, or for a complete tree that has none
		const loaded = this.source.load();
		if (!this.source.complete && this.source.files.size === 0) {
			const grown = new Promise<void>((resolve) => {
				const listener = this.source.onDidChange(() => {
					listener.dispose();
					resolve();
				});
			});
			await Promise.race([loaded, grown]);
		}

		return this.source.tree.map((node) => this.createTreeItem(node));
	}

	/**
	 * Populates `nodeMap` (URI string to node) and records each node's parent for lookups and reveal.
	 *
	 * @param nodes The nodes to index
	 * @param parent The parent node to assign to each node, if any
	 */
	private buildNodeMap(nodes: TreeNode[], parent?: TreeNode): void {
		for (const node of nodes) {
			this.nodeMap.set(node.uri.toString(), node);
			if (parent) {
				(node as any).parent = parent;
			}
			if (node.children) {
				this.buildNodeMap(node.children, node);
			}
		}
	}

	/**
	 * Returns the parent tree item for an element, used by VS Code for reveal and sync.
	 *
	 * @param element The tree item whose parent is requested
	 * @returns The parent tree item, or undefined at the root
	 */
	getParent(element: any): any | undefined {
		if (element && (element as any).treeNode) {
			const node = (element as any).treeNode as TreeNode;
			const parent = (node as any).parent;
			if (parent) {
				return this.createTreeItem(parent);
			}
		}
		return undefined;
	}

	/**
	 * Builds a VS Code TreeItem from a TreeNode, setting collapsible state, tooltip, context value,
	 * and (for files) the click command derived from `defaultOpenMode` and `openWith`.
	 *
	 * @param node The tree node to convert
	 * @returns The configured TreeItem, with the source node attached as `treeNode`
	 */
	private createTreeItem(node: TreeNode): any {
		const collapsibleState =
			node.type === 'folder' && node.children && node.children.length > 0
				? this.CollapsibleState.Collapsed
				: this.CollapsibleState.None;

		const item = new this.TreeItem(node.title, collapsibleState);
		// Keeps open folders open when a larger tree replaces this one.
		item.id = node.uri.toString();

		// Use description from front matter if available, otherwise fallback to path
		item.tooltip = node.description || node.path;

		// Set proper contextValue and resourceUri based on node type
		if (node.type === 'file' && node.uri) {
			item.resourceUri = node.uri;
			item.contextValue = 'file';

			// Get default open mode and file extension
			let defaultOpenMode = 'preview';
			let openWith: Readonly<Record<string, string>> = DEFAULT_OPEN_WITH;

			if (this.workspace.getConfiguration) {
				const config = this.workspace.getConfiguration('workspaceWiki');
				defaultOpenMode = config.get('defaultOpenMode') || 'preview';
				// Validated through the same check the controller applies, so a malformed setting
				// resolves one way rather than giving the tree a dead click the context menu survives.
				// Read through the injected workspace, which keeps this on the seam the tests drive.
				openWith = validateOpenWith(config.get('openWith'));
			}

			// Determine which command to use for default click
			const fileExt = getFileExtension(node.name);
			let defaultCommand = 'vscode.open';

			// Special case: README (no extension) opens the way an `.md` file would, if in preview mode
			if (defaultOpenMode === 'preview') {
				if (!node.name.includes('.') && node.name.toLowerCase() === 'readme') {
					defaultCommand = openWith['md'] || openWith['markdown'] || DEFAULT_OPEN_WITH.md;
				} else if (fileExt && Object.hasOwn(openWith, fileExt) && openWith[fileExt]) {
					// An own-property check, so an extension named after an `Object.prototype` member
					// cannot resolve to a function or an object and be dispatched as a command.
					defaultCommand = openWith[fileExt];
				}
			}

			item.command = {
				command: 'workspace-wiki.handleClick',
				title: 'Open Document',
				arguments: [node.uri, defaultCommand],
			};
		} else if (node.type === 'folder') {
			item.contextValue = 'folder';
			// A real URI, so VS Code resolves the folder icon against the actual file system
			// provider rather than a fabricated `file:` path.
			item.resourceUri = node.uri;
		}

		// Store reference to tree node for getChildren
		(item as any).treeNode = node;

		return item;
	}

	/**
	 * Returns the TreeItem for an element: the element itself when it is already a tree item,
	 * otherwise a new item built from a TreeNode.
	 *
	 * @param element A tree item or a TreeNode
	 * @returns The TreeItem to render
	 */
	getTreeItem(element: any): any {
		// If element has treeNode, it means it's our custom tree item
		if (element && (element as any).treeNode) {
			return element;
		}

		// Otherwise assume it's a TreeNode and create a tree item
		if (element && typeof element === 'object' && element.title) {
			return this.createTreeItem(element);
		}

		return element;
	}

	/**
	 * Drops the loaded tree and fires the change event so VS Code asks for a new one.
	 */
	refresh(): void {
		this.source.refresh();
		this._onDidChangeTreeData.fire(undefined);
	}

	/**
	 * Finds the file tree item matching a URI.
	 *
	 * Lookup is by `uri.toString()`, which is exact and scheme-aware, so no path normalization
	 * or fallback scan is needed.
	 *
	 * @param uri The URI of the file to locate
	 * @returns The matching file tree item, or undefined if not found
	 */
	findNodeByUri(uri: vscode.Uri): any | undefined {
		const node = this.nodeMap.get(uri.toString());
		if (node && node.type === 'file') {
			return this.createTreeItem(node);
		}

		return undefined;
	}

	/** Disposes the tree-data change event emitter and stops following the source. */
	dispose(): void {
		this.sourceListener.dispose();
		// Clean up any resources if needed
		if (this._onDidChangeTreeData && typeof this._onDidChangeTreeData.dispose === 'function') {
			this._onDidChangeTreeData.dispose();
		}
	}
}
