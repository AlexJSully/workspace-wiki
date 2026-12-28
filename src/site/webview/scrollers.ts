/**
 * Makes each code block and table that is wider than the page a named Tab stop, so the arrow keys can
 * scroll it, and leaves the ones that fit out of the Tab order.
 *
 * @param body The rendered page
 * @returns Stops watching; the caller calls it when the page is replaced
 */
export function watchScrollers(body: HTMLElement): () => void {
	const observer = new ResizeObserver((entries) => {
		// A table's own width changes without its wrapper's, as when an image in it loads.
		for (const { target } of entries) {
			const scroller = target.closest<HTMLElement>('.table-scroll, pre');
			if (scroller) {
				update(scroller);
			}
		}
	});
	for (const scroller of body.querySelectorAll('.table-scroll, pre:not(.mermaid)')) {
		observer.observe(scroller);
		const table = scroller.querySelector('table');
		if (table) {
			observer.observe(table);
		}
	}

	return () => observer.disconnect();
}

/**
 * Adds or removes what makes an element a named Tab stop, by whether it scrolls.
 *
 * @param scroller The code block, or the wrapper of a table
 */
function update(scroller: HTMLElement): void {
	if (scroller.scrollWidth > scroller.clientWidth) {
		scroller.tabIndex = 0;
		scroller.setAttribute('role', 'group');
		scroller.setAttribute('aria-label', scroller.tagName === 'PRE' ? 'Scrollable code' : 'Scrollable table');
		return;
	}
	['tabindex', 'role', 'aria-label'].forEach((name) => scroller.removeAttribute(name));
}
