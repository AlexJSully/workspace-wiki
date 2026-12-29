import type { HostToView } from '@docsReader/protocol';
import { eventually } from '../../../test/browserApis';
import { TREES, pages } from './fixtures';

const ROOT = 'file:///workspace-root';

/** Every message the host has sent the page, oldest first. */
let sent: HostToView[];
let listening: jest.SpyInstance;

beforeEach(() => {
	sent = [];
	listening = jest.spyOn(window, 'addEventListener');
	window.addEventListener('message', ({ data }) => sent.push(data));
});
afterEach(async () => {
	// A Docs Reader listens on the window for as long as its tab lives, so each test's has to be stopped.
	listening.mock.calls.forEach(([type, listener]) => window.removeEventListener(type, listener));
	// The host's last answers are still on their way, and would reach the next test.
	await new Promise((resolve) => setTimeout(resolve));
});

/** Finds the first message of a type the host has sent, once it has. */
async function firstSent<T extends HostToView['type']>(type: T): Promise<Extract<HostToView, { type: T }>> {
	await eventually(() => expect(sent.map((message) => message.type)).toContain(type));
	return sent.find((message) => message.type === type) as Extract<HostToView, { type: T }>;
}

/** Loads the harness page with URL parameters, as a Cypress spec does. */
function load(query = ''): void {
	history.replaceState(null, '', `/?${query}`);
	document.body.innerHTML = '<div id="app"></div>';
	jest.isolateModules(() => {
		require('./harness');
	});
}

/** Loads the harness page, then waits for the host to start the Docs Reader. */
async function open(query = ''): Promise<Window['__harness']> {
	load(query);
	await firstSent('init');
	return window.__harness;
}

describe('the harness page', () => {
	test.each([
		{ query: '', classes: ['vscode-light'] },
		{ query: 'vscode=dark', classes: ['vscode-dark'] },
		{ query: 'vscode=light2026', classes: ['vscode-light', 'light-2026'] },
		{ query: 'vscode=dark2026', classes: ['vscode-dark', 'dark-2026'] },
		{ query: 'vscode=hc', classes: ['vscode-high-contrast'] },
		{ query: 'vscode=hcLight', classes: ['vscode-high-contrast-light', 'vscode-high-contrast'] },
		{ query: 'vscode=unknown', classes: ['vscode-light'] },
	])('puts the classes of the theme kind on the body for "$query"', async ({ query, classes }) => {
		await open(query);

		expect([...document.body.classList]).toEqual(classes);
	});

	test.each([
		{ query: 'source=repository', policy: 'img-src blob:' },
		{ query: '', policy: undefined },
	])('limits images for "$query" to $policy', async ({ query, policy }) => {
		await open(query);

		expect(document.head.querySelector('meta')?.content).toBe(policy);
	});

	it('runs the Docs Reader, letting a spec read and clear what it posted', async () => {
		const harness = await open();
		await eventually(() => expect(document.querySelector('.page-title')?.textContent).toBe('Atlas Docs'));
		expect(harness.getPosted().map(({ type }) => type)).toEqual(['ready', 'navigate', 'title']);
		expect(harness.getState()).toHaveProperty('history');

		harness.clearPosted();

		expect(harness.getPosted()).toEqual([]);
	});

	it('delivers a message from a spec to the Docs Reader', async () => {
		const harness = await open('page=README.md');
		await eventually(() => expect(document.querySelector('.page-title')).not.toBeNull());

		harness.deliver({ type: 'pageError', uri: `${ROOT}/README.md`, message: 'Gone.' });

		await eventually(() => expect(document.querySelector('.page-lede')?.textContent).toBe('Gone.'));
	});
});

describe('the host behind the page', () => {
	test.each(Object.keys(TREES))('makes the %s fixture tree of its files', async (fixture) => {
		await open(`fixture=${fixture}`);

		expect(await firstSent('init')).toMatchObject({ tree: TREES[fixture](), complete: true });
	});

	test.each([...pages(location.origin).values()].map((page) => ({ path: page.path, page })))(
		'makes the fixture page of $path',
		async ({ path, page }) => {
			await open(`page=${path}`);

			expect((await firstSent('page')).page).toEqual(page);
		},
	);

	test.each([
		{ query: '', reader: { name: 'Atlas', theme: 'vscode', customCss: [], searchShortcut: true } },
		{ query: 'theme=slate', reader: { theme: 'slate' } },
		{ query: 'customCss=1', reader: { customCss: [`${location.origin}/fixtures/custom.css`] } },
		{ query: 'shortcut=0', reader: { searchShortcut: false } },
		{ query: 'source=repository', reader: { name: 'acme/docs@main', external: { id: ROOT, repository: true } } },
	])('follows the settings in "$query"', async ({ query, reader }) => {
		await open(query);

		expect(await firstSent('init')).toMatchObject({ reader });
	});

	test.each([
		{ query: '', logoSrc: `${location.origin}/fixtures/logo.svg` },
		{ query: 'logo=0', logoSrc: undefined },
		{ query: 'source=repository', logoSrc: undefined },
	])('sends $logoSrc as the logo for "$query"', async ({ query, logoSrc }) => {
		await open(query);

		expect((await firstSent('reader')).reader.logoSrc).toBe(logoSrc);
	});

	it('shows the page asked for while the search for documents goes on', async () => {
		await open('stream=1&page=docs/api.html');

		expect(await firstSent('init')).toMatchObject({ tree: [], complete: false });
		expect(await firstSent('page')).toHaveProperty('page.title', 'API');
		expect(sent.map(({ type }) => type)).not.toContain('tree');
	});
});
