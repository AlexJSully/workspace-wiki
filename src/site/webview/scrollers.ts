/**
 * Makes each code block and table that is wider than the page a named Tab stop, so the arrow keys can
 * scroll it, and leaves the ones that fit out of the Tab order.
 *
 * @param body The rendered page
 * @returns Stops watching; the caller calls it when the page is replaced
 */
export function watchScrollers(body: HTMLElement): () => void {
	const updates = new Map<Element, () => void>();
	const observer = new ResizeObserver((entries) => entries.forEach(({ target }) => updates.get(target)?.()));

	for (const scroller of body.querySelectorAll<HTMLElement>('.table-scroll, pre:not(.mermaid)')) {
		const update = scrollerUpdate(scroller);
		// The contents can widen on their own, as when an image in a table loads or the code font changes.
		for (const watched of [scroller, ...scroller.querySelectorAll(':scope > table, :scope > code')]) {
			updates.set(watched, update);
			observer.observe(watched);
		}
	}

	return () => observer.disconnect();
}

/**
 * Builds what adds or removes the attributes of a named Tab stop, by whether an element scrolls. The
 * ones the document wrote itself, such as the role and name of a text drawing, stay as they are.
 *
 * @param scroller The code block, or the wrapper of a table
 * @returns Brings the attributes up to date with the element's width
 */
function scrollerUpdate(scroller: HTMLElement): () => void {
	const missing = Object.entries({
		tabindex: '0',
		role: 'group',
		'aria-label': scroller.tagName === 'PRE' ? 'Scrollable code' : 'Scrollable table',
	}).filter(([name]) => !scroller.hasAttribute(name));

	return () => {
		const scrolls = scroller.scrollWidth > scroller.clientWidth;
		for (const [name, value] of missing) {
			if (scrolls) {
				scroller.setAttribute(name, value);
			} else {
				scroller.removeAttribute(name);
			}
		}
	};
}
