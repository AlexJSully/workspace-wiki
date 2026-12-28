/**
 * Small helpers the Docs Reader's webview shares: element builders, keyboard focus, and page counts.
 */
import { contextJson } from './helpers';

/**
 * Creates an element with a class and text in one step.
 *
 * @param tag The tag name
 * @param className The class attribute, if any
 * @param text The text content, if any
 * @returns The element
 */
export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const element = document.createElement(tag);
	if (className) {
		element.className = className;
	}
	if (text !== undefined) {
		element.textContent = text;
	}
	return element;
}

/**
 * Creates a link to a wiki page. The app's single click handler reads `data-uri` to move to the
 * page, and the right-click menu reads `data-vscode-context` to name it.
 *
 * @param className The class attribute
 * @param uri `uri.toString()` of the page
 * @param text The link text, if any
 * @returns The link
 */
export function pageLink(className: string, uri: string, text?: string): HTMLAnchorElement {
	const link = el('a', className, text);
	link.href = '#';
	link.dataset.uri = uri;
	link.dataset.vscodeContext = contextJson({ webviewSection: 'doc', uri });
	return link;
}

/**
 * Moves the keyboard focus to an element without scrolling to it, making it focusable if it is not. Does
 * nothing while the reader is typing elsewhere in VS Code, since the Docs Reader would take the focus from there.
 *
 * @param target The element
 */
export function moveFocus(target: HTMLElement): void {
	if (!document.hasFocus()) {
		return;
	}
	// A link without an address reports a `tabIndex` of 0, but cannot take the focus.
	if (target.tabIndex < 0 || target.matches('a:not([href], [tabindex])')) {
		target.tabIndex = -1;
	}
	target.focus({ preventScroll: true });
}

/**
 * Formats a count of pages.
 *
 * @param count How many
 * @returns `1 page` or `N pages`
 */
export function pageCount(count: number): string {
	return `${count} ${count === 1 ? 'page' : 'pages'}`;
}
