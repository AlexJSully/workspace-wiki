import { MAX_PAGE_MEDIA } from '@docsReader/protocol';
import { liveObjectUrls } from '../../test/browserApis';
import { createMockBridge, createMockPage } from '../../test/mocks';
import { PageMedia, mediaPlaceholder } from './pageMedia';

const PAGE = createMockPage({ external: true });

/** Puts a page whose body holds the given images in the document. */
function setUp({ sources = ['a.png', 'b.png'], accepted = [] as string[] } = {}) {
	const bridge = createMockBridge();
	const onAccept = jest.fn();
	const media = new PageMedia(bridge, new Set(accepted), onAccept);
	const article = document.createElement('article');
	const body = document.createElement('div');
	body.append(...sources.map((src) => mediaPlaceholder({ kind: 'Image', alt: `Alt of ${src}`, src, width: '40' })));
	article.append(body);
	document.body.append(article);
	return { bridge, onAccept, media, article, body };
}

const png = (src: string) => ({
	type: 'media' as const,
	uri: PAGE.uri,
	src,
	data: new Uint8Array([1, 2, 3]),
	mimeType: 'image/png',
});

describe('mediaPlaceholder', () => {
	it('keeps what an image inside the wiki needs to be loaded later', () => {
		const { dataset, textContent } = mediaPlaceholder({
			kind: 'Image',
			alt: 'Flow',
			src: 'images/flow.png',
			width: '40',
			height: null,
		});

		expect(textContent).toBe('Image: Flow');
		expect({ ...dataset }).toEqual({
			testid: 'media-placeholder',
			mediaSrc: 'images/flow.png',
			alt: 'Flow',
			width: '40',
		});
	});

	test.each([
		{ media: 'an image on another site', kind: 'Image', src: 'https://x.test/a.png', reason: 'other sites' },
		{ media: 'an image without a scheme', kind: 'Image', src: '//x.test/a.png', reason: 'other sites' },
		{ media: 'an inline image', kind: 'Image', src: 'data:image/png;base64,AA', reason: 'other sites' },
		{ media: 'an image without a source', kind: 'Image', src: undefined, reason: 'other sites' },
		{ media: 'a video', kind: 'Video', src: 'clip.mp4', reason: 'Video is never loaded.' },
		{ media: 'a sound', kind: 'Audio', src: 'clip.mp3', reason: 'Audio is never loaded.' },
	] as const)('never offers to load $media, and says why', ({ kind, src, reason }) => {
		const placeholder = mediaPlaceholder({ kind, alt: '', src });

		expect(placeholder.dataset.mediaSrc).toBeUndefined();
		expect(placeholder.title).toContain(reason);
		expect(placeholder.textContent).toBe(kind);
	});
});

describe('PageMedia', () => {
	it('asks for nothing until the reader chooses to load the images', () => {
		const { bridge, media, article, body, onAccept } = setUp({ sources: ['a.png', 'b.png', 'a.png'] });
		media.show(PAGE, body, 'acme/docs');
		expect(bridge.posted).toEqual([]);
		expect(article.querySelector('[role="note"]')?.textContent).toContain('They come from acme/docs');

		article.querySelector('button')?.click();

		expect(bridge.posted).toEqual([{ type: 'loadMedia', uri: PAGE.uri, sources: ['a.png', 'b.png'] }]);
		expect([...media.accepted]).toEqual([PAGE.uri]);
		expect(onAccept).toHaveBeenCalledTimes(1);
		expect(article.querySelector('[role="note"]')).toBeNull();
		expect(document.activeElement).toBe(body);
	});

	it('loads the images of a page the reader accepted before, without asking', () => {
		const { bridge, media, article, body } = setUp({ accepted: [PAGE.uri] });

		media.show(PAGE, body, 'acme/docs');

		expect(bridge.posted).toEqual([{ type: 'loadMedia', uri: PAGE.uri, sources: ['a.png', 'b.png'] }]);
		expect(article.querySelector('[role="note"]')).toBeNull();
	});

	it('shows no warning on a page without images to load', () => {
		const { media, article, body } = setUp({ sources: ['https://x.test/a.png'] });

		media.show(PAGE, body, 'acme/docs');

		expect(article.querySelector('[role="note"]')).toBeNull();
	});

	test.each([
		{ over: 0, warns: false },
		{ over: 1, warns: true },
	])('asks for at most the limit, with $over over it', ({ over, warns }) => {
		const sources = Array.from({ length: MAX_PAGE_MEDIA + over }, (_, index) => `${index}.png`);
		const { bridge, media, article, body } = setUp({ sources });
		media.show(PAGE, body, 'acme/docs');
		expect(article.textContent?.includes(`Only the first ${MAX_PAGE_MEDIA}`)).toBe(warns);

		article.querySelector('button')?.click();

		expect(bridge.posted).toEqual([
			{ type: 'loadMedia', uri: PAGE.uri, sources: sources.slice(0, MAX_PAGE_MEDIA) },
		]);
	});

	it('puts an image that arrives in place of each of its placeholders', () => {
		const { media, body } = setUp({ sources: ['a.png', 'b.png', 'a.png'] });

		media.receive(png('a.png'), body);

		const images = [...body.querySelectorAll('img')];
		expect(images.map(({ alt }) => alt)).toEqual(['Alt of a.png', 'Alt of a.png']);
		expect(images[0].getAttribute('width')).toBe('40');
		expect(liveObjectUrls().get(images[0].src)?.type).toBe('image/png');
		expect(body.querySelectorAll('[data-media-src]')).toHaveLength(1);
	});

	it('writes why an image could not be loaded, and does not offer it again', () => {
		const { bridge, media, article, body } = setUp({ sources: ['a.png'] });

		media.receive({ type: 'media', uri: PAGE.uri, src: 'a.png', error: 'It was not found.' }, body);
		media.show(PAGE, body, 'acme/docs');

		expect(body.textContent).toBe('Image: Alt of a.png (not loaded: It was not found.)');
		expect(article.querySelector('button')).toBeNull();
		expect(bridge.posted).toEqual([]);
	});

	it('holds no bytes for an image the page does not have', () => {
		const { media, body } = setUp();

		media.receive(png('other.png'), body);

		expect(liveObjectUrls().size).toBe(0);
	});

	it('frees the images of a page being replaced', () => {
		const { media, body } = setUp();
		media.receive(png('a.png'), body);
		media.receive(png('b.png'), body);
		expect(liveObjectUrls().size).toBe(2);

		media.release();

		expect(liveObjectUrls().size).toBe(0);
	});
});
