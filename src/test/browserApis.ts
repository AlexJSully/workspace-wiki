/**
 * The browser features jsdom leaves out and the Docs Reader's webview uses, with controls for what a
 * browser would report. Jest loads it before each webview test file and puts it back after each test.
 */
import { TextDecoder, TextEncoder } from 'node:util';

/** Elements each `ResizeObserver` in use watches. */
const resizeWatchers = new Map<MockResizeObserver, Set<Element>>();
/** Headings each `IntersectionObserver` in use watches. */
const intersectionWatchers = new Map<MockIntersectionObserver, Set<Element>>();
/** Media queries that match, as written in the source. */
const matchingMedia = new Set<string>();
/** What to call when a media query starts or stops matching, by query. */
const mediaListeners = new Map<string, Set<() => void>>();
/** Object URLs created and not yet revoked, with what each holds. */
const objectUrls = new Map<string, Blob>();
let windowFocused = true;
let urlCount = 0;

class MockResizeObserver implements ResizeObserver {
	constructor(readonly callback: ResizeObserverCallback) {
		resizeWatchers.set(this, new Set());
	}
	observe(target: Element): void {
		resizeWatchers.get(this)?.add(target);
	}
	unobserve(target: Element): void {
		resizeWatchers.get(this)?.delete(target);
	}
	disconnect(): void {
		resizeWatchers.get(this)?.clear();
	}
}

class MockIntersectionObserver implements IntersectionObserver {
	readonly root: Element | Document | null;
	readonly rootMargin: string;
	readonly scrollMargin = '';
	readonly thresholds = [0];

	constructor(
		readonly callback: IntersectionObserverCallback,
		{ root = null, rootMargin = '' }: IntersectionObserverInit = {},
	) {
		this.root = root;
		this.rootMargin = rootMargin;
		intersectionWatchers.set(this, new Set());
	}
	observe(target: Element): void {
		intersectionWatchers.get(this)?.add(target);
	}
	unobserve(target: Element): void {
		intersectionWatchers.get(this)?.delete(target);
	}
	disconnect(): void {
		intersectionWatchers.get(this)?.clear();
	}
	takeRecords(): IntersectionObserverEntry[] {
		return [];
	}
}

/**
 * Sets an element's scroll width and visible width, then tells the observers watching it.
 *
 * @param element The element
 * @param widths Its `scrollWidth` and `clientWidth`, which jsdom reports as 0
 */
export function resize(element: Element, widths: { scrollWidth: number; clientWidth: number }): void {
	for (const [name, value] of Object.entries(widths)) {
		Object.defineProperty(element, name, { configurable: true, value });
	}
	notifyResize(element);
}

/**
 * Tells the observers watching an element that its size changed.
 *
 * @param element The element
 */
export function notifyResize(element: Element): void {
	for (const [observer, targets] of resizeWatchers) {
		if (targets.has(element)) {
			observer.callback([{ target: element } as unknown as ResizeObserverEntry], observer);
		}
	}
}

/**
 * Tells the observers watching some elements that they came into view or left it.
 *
 * @param changes Each element, and whether it is now in view
 */
export function intersect(changes: [Element, boolean][]): void {
	for (const [observer, targets] of intersectionWatchers) {
		const entries = changes
			.filter(([target]) => targets.has(target))
			.map(([target, isIntersecting]) => ({ target, isIntersecting }) as IntersectionObserverEntry);
		if (entries.length > 0) {
			observer.callback(entries, observer);
		}
	}
}

/**
 * Makes a media query match or stop matching, and tells its listeners.
 *
 * @param query The query, written as the source writes it
 * @param matches Whether it matches
 */
export function setMedia(query: string, matches: boolean): void {
	if (matches) {
		matchingMedia.add(query);
	} else {
		matchingMedia.delete(query);
	}
	mediaListeners.get(query)?.forEach((listener) => listener());
}

/**
 * Sets whether the page has the keyboard focus, rather than another part of VS Code.
 *
 * @param focused Whether it does
 */
export function setWindowFocus(focused: boolean): void {
	windowFocused = focused;
}

/**
 * Places an element on screen; jsdom reports every element at 0, 0 with no size.
 *
 * @param element The element
 * @param box Its edges
 */
export function place(element: Element, box: { top: number; bottom: number; left?: number }): void {
	const { top, bottom, left = 0 } = box;
	element.getBoundingClientRect = () => new DOMRect(left, top, 0, bottom - top);
}

/**
 * Lists the object URLs created and not yet revoked.
 *
 * @returns Each URL and what it holds
 */
export function liveObjectUrls(): ReadonlyMap<string, Blob> {
	return objectUrls;
}

/**
 * Waits until an assertion holds, for work that spans several turns of the page's event loop.
 *
 * @param assertion Throws until what it checks is true
 * @throws What the assertion threw last, when it does not hold within a second
 */
export async function eventually(assertion: () => void): Promise<void> {
	const deadline = Date.now() + 1000;
	for (;;) {
		try {
			assertion();
			return;
		} catch (error) {
			if (Date.now() > deadline) {
				throw error;
			}
		}
		await new Promise((resolve) => setTimeout(resolve, 5));
	}
}

/** Forgets everything a test set, and empties the page. */
export function resetBrowser(): void {
	resizeWatchers.clear();
	intersectionWatchers.clear();
	matchingMedia.clear();
	mediaListeners.clear();
	objectUrls.clear();
	windowFocused = true;
	document.head.replaceChildren();
	document.body.replaceChildren();
	document.body.removeAttribute('class');
}

/** Adds the missing features to the page. */
function install(): void {
	Object.assign(globalThis, {
		TextDecoder,
		TextEncoder,
		ResizeObserver: MockResizeObserver,
		IntersectionObserver: MockIntersectionObserver,
		CSS: {
			// Enough for the ids in the tests: jsdom's selectors do not read the numeric escape a leading digit needs.
			escape: (value: string) => value.replace(/[^\w\u0080-\uffff-]/g, '\\$&'),
		},
		matchMedia: (query: string) => ({
			media: query,
			get matches() {
				return matchingMedia.has(query);
			},
			addEventListener: (_type: 'change', listener: () => void) => {
				mediaListeners.set(query, (mediaListeners.get(query) ?? new Set()).add(listener));
			},
		}),
	});
	Element.prototype.scrollIntoView = () => undefined;
	document.hasFocus = () => windowFocused;
	URL.createObjectURL = (blob) => {
		const url = `blob:test/${urlCount++}`;
		objectUrls.set(url, blob as Blob);
		return url;
	};
	URL.revokeObjectURL = (url) => objectUrls.delete(url);
}

install();
afterEach(resetBrowser);
