import { el, moveFocus } from './dom';
import { loadScript } from './loadScript';

/** The global the Mermaid browser bundle defines. */
interface MermaidApi {
	initialize(config: Record<string, unknown>): void;
	run(options: { nodes: HTMLElement[] }): Promise<void>;
}

declare global {
	// eslint-disable-next-line no-unused-vars
	interface Window {
		/** The Mermaid bundle as text, set once {@link loadScript} has added it to the page. */
		mermaidSource?: string;
		/** Set by the Mermaid bundle in the frame it runs in. */
		mermaid?: MermaidApi;
	}
}

/** The frame Mermaid runs in. */
interface Workshop {
	frame: HTMLIFrameElement;
	body: HTMLElement;
	mermaid: MermaidApi;
}

/** The one {@link Workshop}, opened by the first page that has a diagram. */
let workshop: Promise<Workshop> | undefined;

/** The source of each block drawn, which its drawing replaces, for drawing it again. */
const sources = new WeakMap<HTMLElement, Node>();

/**
 * Adds an empty document to the page in a frame, under the page's own Content Security Policy.
 *
 * @param frame The frame, not yet in the page
 * @param parent The element to add it to
 * @param still Whether to stop animations whatever the operating system asks for
 * @returns The frame's document, once it can be written to
 */
async function openFrame(frame: HTMLIFrameElement, parent: HTMLElement, still = false): Promise<Document> {
	// The rules size a diagram to its frame, which has the diagram's own proportions.
	const size =
		'body{margin:0;overflow:hidden}body>svg{display:block;width:100%;height:auto;max-width:none!important}';
	const motion = `@media ${still ? 'all' : '(prefers-reduced-motion:reduce)'}{*{animation:none!important}}`;
	frame.srcdoc = `<!doctype html><style>${size}${motion}</style>`;
	await new Promise((resolve) => {
		frame.addEventListener('load', resolve, { once: true });
		parent.append(frame);
	});
	if (!frame.contentDocument) {
		throw new Error('The frame for a diagram did not open');
	}
	return frame.contentDocument;
}

/**
 * Runs Mermaid in a hidden frame.
 *
 * @param src URL of the script that holds the Mermaid bundle as text
 * @param nonce The page's script nonce
 * @returns The frame and the Mermaid API in it
 */
async function openWorkshop(src: string, nonce: string | undefined): Promise<Workshop> {
	// VS Code serves files only to the page itself, so the frame is given the bundle's text to run.
	await loadScript(src, nonce);
	const frame = el('iframe', 'mermaid-workshop');
	const doc = await openFrame(frame, document.body);
	const script = doc.createElement('script');
	if (nonce) {
		script.nonce = nonce;
	}
	script.textContent = window.mermaidSource ?? '';
	doc.head.append(script);

	const mermaid = frame.contentWindow?.mermaid;
	if (!mermaid) {
		frame.remove();
		throw new Error('Mermaid did not load');
	}
	return { frame, body: doc.body, mermaid };
}

/**
 * Draws one block's diagram in the workshop.
 *
 * @param workshop The frame Mermaid runs in
 * @param block The diagram's block, which is left as it is
 * @returns The drawing
 */
async function draw({ frame, body, mermaid }: Workshop, block: HTMLElement): Promise<SVGSVGElement> {
	const source = sources.get(block) ?? block.cloneNode(true);
	sources.set(block, source);
	const node = body.ownerDocument.createElement('div');
	// Copied as nodes: sanitized HTML that is written out and parsed again can come back as something else.
	node.append(...body.ownerDocument.importNode(source, true).childNodes);
	body.append(node);
	try {
		// Some diagrams, such as Gantt charts, are laid out to the width they are given.
		const { paddingLeft, paddingRight } = getComputedStyle(block);
		frame.style.width = `${block.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)}px`;
		await mermaid.run({ nodes: [node] });

		const svg = node.querySelector('svg');
		if (!svg) {
			throw new Error('Mermaid drew nothing');
		}
		if (svg.getAttribute('overflow') === 'visible') {
			fitToContent(svg);
		}
		return svg;
	} finally {
		node.remove();
	}
}

/**
 * Widens a drawing to hold what it draws past its own edges, such as a radar chart's legend, which a
 * frame would cut off.
 *
 * @param svg The drawing, still in the workshop, where it can be measured
 */
function fitToContent(svg: SVGSVGElement): void {
	const view = svg.viewBox.baseVal;
	const content = svg.getBBox();
	const left = Math.min(view.x, content.x);
	const top = Math.min(view.y, content.y);
	const width = Math.max(view.x + view.width, content.x + content.width) - left;
	const height = Math.max(view.y + view.height, content.y + content.height) - top;
	svg.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);
	svg.style.maxWidth = `${width}px`;
}

/**
 * Puts a drawing in a frame of its own that cannot run script, hidden after what its block shows.
 *
 * @param block The diagram's block
 * @param svg The drawing
 * @param name What to call the diagram when it has no title of its own
 * @param still Whether to stop its animations
 * @returns The frame
 */
async function frameDrawing(
	block: HTMLElement,
	svg: SVGSVGElement,
	name: string,
	still: boolean,
): Promise<HTMLIFrameElement> {
	const { width, height } = svg.viewBox.baseVal;
	const frame = el('iframe');
	frame.setAttribute('sandbox', 'allow-same-origin');
	frame.title = svg.querySelector(':scope > title')?.textContent || name;
	if (!svg.querySelector('a')) {
		// A frame is a Tab stop even with nothing in it to use.
		frame.tabIndex = -1;
	}
	frame.style.maxWidth = svg.style.maxWidth || `${width}px`;
	frame.style.aspectRatio = `${width} / ${height}`;

	frame.style.display = 'none';
	const doc = await openFrame(frame, block, still);
	doc.body.append(svg);
	// Mermaid shows a node's tooltip in the document it draws in, which is hidden.
	for (const node of svg.querySelectorAll('g[title]')) {
		const tooltip = doc.createElementNS('http://www.w3.org/2000/svg', 'title');
		tooltip.textContent = node.getAttribute('title');
		node.prepend(tooltip);
	}
	passOnEvents(frame, doc);
	return frame;
}

/**
 * Shows a frame in place of its block's source or earlier drawing, taking over the focus of the latter.
 *
 * @param block The diagram's block
 * @param frame The frame, already in the block
 */
function reveal(block: HTMLElement, frame: HTMLIFrameElement): void {
	const held = block.contains(document.activeElement);
	// The frame stays where it is, since moving one empties it.
	[...block.childNodes].filter((node) => node !== frame).forEach((node) => node.remove());
	frame.style.display = '';
	block.classList.add('mermaid-rendered');
	if (held) {
		moveFocus(frame);
	}
}

/**
 * Repeats on a frame the key presses and right-clicks made inside it, which would otherwise not reach
 * the Docs Reader's shortcuts or VS Code's menu. VS Code's own shortcuts ignore a repeated key press.
 *
 * @param frame The frame
 * @param doc The document in it
 */
function passOnEvents(frame: HTMLIFrameElement, doc: Document): void {
	const repeat = (event: Event, copy: Event) => {
		if (!frame.dispatchEvent(copy)) {
			event.preventDefault();
		}
	};
	doc.addEventListener('keydown', (event) => {
		// VS Code would cancel the browser's copy to make its own, then ignore the repeated key press.
		const copies = event.key.toLowerCase() === 'c' && (event.metaKey || event.ctrlKey);
		if (!copies) {
			repeat(event, new KeyboardEvent('keydown', event));
		}
	});
	doc.addEventListener('contextmenu', (event) => {
		const { left, top } = frame.getBoundingClientRect();
		const position = { clientX: left + event.clientX, clientY: top + event.clientY };
		repeat(event, new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...position }));
	});
}

/** What {@link renderMermaid} needs from the page. */
export interface MermaidOptions {
	/** URL of the script that holds the Mermaid bundle as text. */
	src: string | undefined;
	/** The page's script nonce. */
	nonce: string | undefined;
	/** Whether to use Mermaid's dark palette. */
	dark: boolean;
	/** Whether VS Code asks for no animation; the operating system's own setting always applies. */
	still: boolean;
	/** Receives the body of each diagram's frame, whose clicks do not reach the page. */
	onDraw: (body: HTMLElement) => void;
}

/**
 * Draws every Mermaid block in a container, one at a time, each in a frame so that the CSS a diagram
 * writes cannot match the local paths in the page's links and send them to a website. A block that
 * fails keeps its source text and gains the error, rather than vanishing. Called again, it replaces each
 * drawing once the new one is ready.
 *
 * @param container The rendered page
 * @param options What the page supplies
 * @returns Stops drawing the remaining diagrams; the caller calls it when the page is replaced or drawn again
 */
export function renderMermaid(container: HTMLElement, { src, nonce, dark, still, onDraw }: MermaidOptions): () => void {
	const blocks = [...container.querySelectorAll<HTMLElement>('pre.mermaid')]
		.map((block, index) => ({ block, name: `Diagram ${index + 1}` }))
		.filter(({ block }) => !block.classList.contains('mermaid-failed'));
	let cancelled = false;
	if (blocks.length === 0 || !src) {
		return () => undefined;
	}

	void (async () => {
		try {
			workshop ??= openWorkshop(src, nonce);
			const opened = await workshop;
			if (cancelled) {
				return;
			}
			opened.mermaid.initialize({
				startOnLoad: false,
				securityLevel: 'strict',
				theme: dark ? 'dark' : 'default',
				// A label is drawn after the page is sanitized, and the Docs Reader acts on `data-*` attributes.
				dompurifyConfig: { ALLOW_DATA_ATTR: false },
				// Added to the settings a diagram cannot change.
				secure: ['themeCSS', 'fontFamily', 'altFontFamily', 'dompurifyConfig'],
			});
			for (const { block, name } of blocks) {
				try {
					const svg = await draw(opened, block);
					if (cancelled) {
						return;
					}
					const frame = await frameDrawing(block, svg, name, still);
					if (cancelled) {
						frame.remove();
						return;
					}
					reveal(block, frame);
					onDraw(svg.ownerDocument.body);
				} catch (error) {
					if (cancelled) {
						return;
					}
					markFailed(block, error);
				}
			}
		} catch (error) {
			// The next page with a diagram tries again.
			workshop = undefined;
			if (!cancelled) {
				blocks.forEach(({ block }) => markFailed(block, error));
			}
		}
	})();

	return () => {
		cancelled = true;
	};
}

/**
 * Notes a diagram's failure under its source.
 *
 * @param block The diagram's block
 * @param error What went wrong
 */
function markFailed(block: HTMLElement, error: unknown): void {
	block.classList.add('mermaid-failed');
	const note = document.createElement('p');
	note.className = 'mermaid-error';
	// Mermaid throws plain objects, or errors of its own frame, which are not an `Error` of this page.
	const { message } = error as { message?: string };
	note.textContent = `This diagram could not be drawn: ${message ?? String(error)}`;
	block.after(note);
}
