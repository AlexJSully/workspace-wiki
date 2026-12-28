import type { ReaderNode } from '@docsReader/protocol';
import { el, moveFocus, pageLink } from './dom';
import { findAncestors } from './helpers';

/**
 * The left navigation: the wiki tree, mirroring the sidebar's order and titles.
 *
 * The tree's elements are built once for each part of the tree that arrives; moving between pages only
 * moves the current-page marker and opens the folders above it, so a large wiki is not rebuilt on every
 * click.
 */
export class NavTree {
	private tree: ReaderNode[] = [];
	private readonly links = new Map<string, HTMLAnchorElement>();
	private readonly folders = new Map<string, { button: HTMLButtonElement; group: HTMLElement }>();
	private active: HTMLAnchorElement | undefined;
	/** The page being shown, which the tree may not have reached yet. */
	private activeUri: string | undefined;

	/**
	 * @param nav The `<nav>` element to fill
	 * @param expanded URIs of the open folders, shared with the app so it survives the tab being hidden
	 * @param onExpandedChange Called after a folder opens or closes, so the app can save its state
	 */
	constructor(
		private readonly nav: HTMLElement,
		readonly expanded: Set<string>,
		private readonly onExpandedChange: () => void,
	) {}

	/**
	 * Shows a larger part of the tree, or a refreshed one, keeping the current page marked, focus where it
	 * is, and the entries in view still.
	 *
	 * @param tree The wiki tree loaded so far
	 * @param complete Whether that is all of it
	 */
	update(tree: ReaderNode[], complete: boolean): void {
		const entries = [...this.nav.querySelectorAll<HTMLElement>('[data-uri], [data-folder]')];
		const focused = entries.find((entry) => entry === document.activeElement);
		const view = this.nav.getBoundingClientRect();
		const held = [this.active, ...entries].find((entry) => {
			const box = entry?.getBoundingClientRect();
			return box && box.bottom > view.top && box.top < view.bottom;
		});
		const heldTop = held?.getBoundingClientRect().top ?? 0;
		const wasMarked = this.active !== undefined;

		this.render(tree, complete);

		if (wasMarked) {
			// Marked without `setActive`, which would reopen a folder the reader closed.
			this.active = this.links.get(this.activeUri ?? '');
			this.active?.setAttribute('aria-current', 'page');
		} else {
			this.setActive(this.activeUri);
		}
		const refocused = this.replacementOf(focused);
		if (refocused) {
			moveFocus(refocused);
		}
		const moved = this.replacementOf(held);
		if (moved) {
			this.nav.scrollTop += moved.getBoundingClientRect().top - heldTop;
		}
	}

	private replacementOf(entry: HTMLElement | undefined): HTMLElement | undefined {
		return this.links.get(entry?.dataset.uri ?? '') ?? this.folders.get(entry?.dataset.folder ?? '')?.button;
	}

	private render(tree: ReaderNode[], complete: boolean): void {
		this.tree = tree;
		this.links.clear();
		this.folders.clear();
		this.active = undefined;
		this.nav.replaceChildren(this.renderList(tree, 0));
		if (!complete || tree.length === 0) {
			this.nav.append(el('p', 'nav-empty', complete ? 'No documents found.' : 'Loading pages…'));
		}
	}

	/**
	 * Marks the page being shown, opening every folder above it.
	 *
	 * @param uri The page, or undefined when no page is shown (the landing page and search results)
	 */
	setActive(uri: string | undefined): void {
		this.activeUri = uri;
		this.active?.removeAttribute('aria-current');
		this.active = uri ? this.links.get(uri) : undefined;
		if (!uri || !this.active) {
			return;
		}

		let opened = false;
		for (const node of findAncestors(this.tree, uri).slice(0, -1)) {
			if (!this.expanded.has(node.uri)) {
				this.expanded.add(node.uri);
				opened = true;
			}
			this.showFolder(node.uri, true);
		}
		if (opened) {
			this.onExpandedChange();
		}

		this.active.setAttribute('aria-current', 'page');
		// Scrolled by hand, since Chromium starts the next Tab press from what `scrollIntoView` shows.
		const view = this.nav.getBoundingClientRect();
		const entry = this.active.getBoundingClientRect();
		this.nav.scrollTop += Math.min(entry.top - view.top, 0) || Math.max(entry.bottom - view.bottom, 0);
	}

	/**
	 * Opens a closed folder or closes an open one.
	 *
	 * @param uri The folder
	 */
	toggle(uri: string): void {
		const open = !this.expanded.has(uri);
		if (open) {
			this.expanded.add(uri);
		} else {
			this.expanded.delete(uri);
		}
		this.showFolder(uri, open);
		this.onExpandedChange();
	}

	private showFolder(uri: string, open: boolean): void {
		const folder = this.folders.get(uri);
		if (folder) {
			folder.button.setAttribute('aria-expanded', String(open));
			folder.group.hidden = !open;
		}
	}

	private renderList(nodes: ReaderNode[], depth: number): HTMLUListElement {
		const list = el('ul', depth === 0 ? 'nav-list' : 'nav-list nav-group');
		for (const node of nodes) {
			const item = el('li', 'nav-item');
			if (node.type === 'folder') {
				const open = this.expanded.has(node.uri);
				const button = el('button', 'nav-folder');
				button.type = 'button';
				button.dataset.folder = node.uri;
				button.dataset.testid = 'nav-folder';
				button.setAttribute('aria-expanded', String(open));
				const chevron = el('span', 'chevron');
				chevron.setAttribute('aria-hidden', 'true');
				button.append(el('span', 'nav-label', node.title), chevron);

				const group = this.renderList(node.children ?? [], depth + 1);
				group.hidden = !open;
				this.folders.set(node.uri, { button, group });
				item.append(button, group);
			} else {
				const link = pageLink('nav-link', node.uri);
				link.dataset.testid = 'nav-link';
				link.title = node.description ?? node.path;
				link.append(el('span', 'nav-label', node.title));
				this.links.set(node.uri, link);
				item.append(link);
			}
			list.append(item);
		}
		return list;
	}
}

/**
 * Builds the breadcrumb trail for a page: Home, then each folder above it, then the page.
 *
 * @param tree The wiki tree
 * @param uri The page
 * @returns The `<nav>` holding the trail; its Home link carries `data-home` for the app's click handler
 */
export function breadcrumbs(tree: ReaderNode[], uri: string): HTMLElement {
	const crumbs = el('nav', 'breadcrumbs');
	crumbs.setAttribute('aria-label', 'Breadcrumbs');
	crumbs.dataset.testid = 'breadcrumbs';
	const list = el('ol');

	const home = el('a', undefined, 'Home');
	home.href = '#';
	home.dataset.home = '';
	const homeItem = el('li');
	homeItem.append(home);
	list.append(homeItem);

	const chain = findAncestors(tree, uri);
	chain.forEach((node, index) => {
		const label = el('span', undefined, node.title);
		if (index === chain.length - 1) {
			label.setAttribute('aria-current', 'page');
		}
		const item = el('li');
		item.append(label);
		list.append(item);
	});

	crumbs.append(list);
	return crumbs;
}
