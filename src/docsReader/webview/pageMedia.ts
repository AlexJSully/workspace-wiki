import { type HostToView, MAX_PAGE_MEDIA, type PageData } from '@docsReader/protocol';
import type { HostBridge } from './bridge';
import { el, moveFocus } from './dom';

/** The images of an external source's pages: placeholders until the reader loads a page's images. */
export class PageMedia {
	/** Object URLs of the images shown, each holding its bytes until revoked. */
	private urls: string[] = [];

	/**
	 * @param bridge The route to the host, which reads the images
	 * @param accepted The pages whose images the reader chose to load, by URI
	 * @param onAccept Called when a page is added to them
	 */
	constructor(
		private readonly bridge: HostBridge,
		readonly accepted: Set<string>,
		private readonly onAccept: () => void,
	) {}

	/**
	 * Warns once at the top of a page that has images to load, or loads them when the reader already
	 * chose to on this page.
	 *
	 * @param page The page
	 * @param body Its rendered body
	 * @param readerName The source's name, for the warning
	 */
	show(page: PageData, body: HTMLElement, readerName: string): void {
		const sources = placeholdersIn(body).map((placeholder) => placeholder.dataset.mediaSrc ?? '');
		const distinct = [...new Set(sources)];
		if (distinct.length === 0) {
			return;
		}
		if (this.accepted.has(page.uri)) {
			this.request(page.uri, distinct);
			return;
		}

		const bar = el('div', 'page-notice media-warning');
		bar.dataset.testid = 'media-warning';
		bar.setAttribute('role', 'note');
		const load = el('button', 'button', 'Load media');
		load.type = 'button';
		load.dataset.testid = 'load-media';
		load.addEventListener('click', () => {
			this.accepted.add(page.uri);
			this.onAccept();
			bar.remove();
			moveFocus(body);
			this.request(page.uri, distinct);
		});
		const some = distinct.length > MAX_PAGE_MEDIA ? ` Only the first ${MAX_PAGE_MEDIA} can be loaded.` : '';
		bar.append(
			el(
				'p',
				undefined,
				`Images on this page are not loaded. They come from ${readerName}, not from your workspace, and may be unsafe. Load them only if you trust it.${some}`,
			),
			load,
		);
		body.before(bar);
	}

	/**
	 * Shows an image the host sent, or why there is none, in place of its placeholders.
	 *
	 * @param message The host's answer
	 * @param body The body of the page it is for
	 */
	receive(message: Extract<HostToView, { type: 'media' }>, body: HTMLElement): void {
		const placeholders = placeholdersIn(body).filter(({ dataset }) => dataset.mediaSrc === message.src);
		if (placeholders.length === 0) {
			return;
		}
		if ('error' in message) {
			placeholders.forEach((placeholder) => {
				placeholder.append(` (not loaded: ${message.error})`);
				delete placeholder.dataset.mediaSrc;
			});
			return;
		}
		const url = URL.createObjectURL(new Blob([message.data], { type: message.mimeType }));
		this.urls.push(url);
		for (const placeholder of placeholders) {
			const image = el('img');
			image.src = url;
			image.alt = placeholder.dataset.alt ?? '';
			for (const side of ['width', 'height'] as const) {
				const size = placeholder.dataset[side];
				if (size) {
					image.setAttribute(side, size);
				}
			}
			placeholder.replaceWith(image);
		}
	}

	/** Frees the images of the page being replaced. */
	release(): void {
		this.urls.forEach((url) => URL.revokeObjectURL(url));
		this.urls = [];
	}

	private request(uri: string, sources: string[]): void {
		this.bridge.post({ type: 'loadMedia', uri, sources: sources.slice(0, MAX_PAGE_MEDIA) });
	}
}

/**
 * Builds what stands in for an image, video, or sound of an external page.
 *
 * @param media The element, or for an image page its name and path
 * @returns The placeholder, which can be loaded only when it has a source inside the wiki
 */
export function mediaPlaceholder(media: {
	kind: 'Image' | 'Video' | 'Audio';
	alt: string;
	src?: string;
	width?: string | null;
	height?: string | null;
}): HTMLElement {
	const { kind, alt, src, width, height } = media;
	const placeholder = el('span', 'media-placeholder', alt ? `${kind}: ${alt}` : kind);
	placeholder.dataset.testid = 'media-placeholder';
	const elsewhere = src === undefined || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src);
	if (kind !== 'Image' || elsewhere) {
		placeholder.title = kind === 'Image' ? 'Images from other sites are never loaded.' : `${kind} is never loaded.`;
		return placeholder;
	}
	Object.assign(placeholder.dataset, { mediaSrc: src, alt, ...(width && { width }), ...(height && { height }) });
	return placeholder;
}

/** The placeholders of a page whose images can still be loaded. */
function placeholdersIn(body: HTMLElement): HTMLElement[] {
	return [...body.querySelectorAll<HTMLElement>('[data-media-src]')];
}
