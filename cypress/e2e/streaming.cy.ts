import type { SiteNode } from '@site/protocol';
import { TREES, file, fullTree } from '../../src/site/webview/harness/fixtures';

const ARCHITECTURE = 'docs/architecture.md';
const README_URI = 'file:///workspace-root/README.md';
const SITE = { name: 'Atlas', theme: 'vscode' as const, customCss: [], searchShortcut: true };

/** The first top-level entries of the fixture tree: the README, and the docs folder down to one page. */
function firstBatch(): SiteNode[] {
	const [readme, ...rest] = fullTree();
	const docs = rest.find((node) => node.path === 'docs')!;
	return [readme, { ...docs, children: docs.children?.filter((node) => node.path === ARCHITECTURE) }];
}

/** Top-level pages, enough of them to make the navigation scroll. */
function guides(from: number, to: number): SiteNode[] {
	return Array.from({ length: to - from + 1 }, (_, index) =>
		file(`guide-${from + index}.md`, `Guide ${from + index}`),
	);
}

const currentPage = () => cy.get(`${byTestId('nav-link')}[aria-current="page"]`);

describe('Loading the tree in batches', () => {
	it('shows the page first, then grows the navigation around it', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');
		cy.get(byTestId('nav')).should('have.text', 'Loading pages…');
		cy.get(byTestId('nav-link')).should('not.exist');

		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		currentPage().should('have.text', 'Architecture').and('be.visible');
		cy.get(byTestId('nav')).should('contain.text', 'Loading pages…');
		cy.get(`${byTestId('breadcrumbs')} li`).should('have.length', 3);

		cy.hostSends({ type: 'tree', tree: fullTree(), complete: true });
		cy.contains(byTestId('nav-link'), 'Getting Started').should('be.visible');
		currentPage().should('have.text', 'Architecture').and('be.visible');
		cy.get(byTestId('nav')).should('not.contain.text', 'Loading pages…');
		cy.hostReceived('navigate').should('have.length', 1);
	});

	it('keeps focus, and a folder the reader closed, as they are', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.contains(byTestId('nav-folder'), 'Docs').click();
		cy.contains(byTestId('nav-folder'), 'Docs').focus();

		cy.hostSends({ type: 'tree', tree: fullTree(), complete: true });
		cy.contains(byTestId('nav-link'), 'Getting Started').should('be.visible');
		cy.contains(byTestId('nav-folder'), 'Docs').should('have.focus').and('have.attr', 'aria-expanded', 'false');
	});

	it('leaves the focus in an editor beside the site when the tree arrives', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.contains(byTestId('nav-folder'), 'Docs').focus();
		cy.document().then((doc) => cy.stub(doc, 'hasFocus').returns(false));

		cy.hostSends({ type: 'tree', tree: fullTree(), complete: true });
		cy.contains(byTestId('nav-link'), 'Getting Started').should('be.visible');
		cy.contains(byTestId('nav-folder'), 'Docs').should('not.have.focus');
	});

	it('holds the entries in view still while pages are added above them', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: guides(40, 99), complete: false });
		cy.contains(byTestId('nav-link'), 'Guide 70').scrollIntoView();

		cy.contains(byTestId('nav-link'), 'Guide 70').then((link) => {
			const before = link[0].getBoundingClientRect().top;
			cy.hostSends({ type: 'tree', tree: guides(10, 99), complete: true });
			cy.contains(byTestId('nav-link'), 'Guide 10').should('exist');
			cy.contains(byTestId('nav-link'), 'Guide 70').should((moved) => {
				expect(moved[0].getBoundingClientRect().top).to.be.closeTo(before, 1);
			});
		});
	});

	it('holds the navigation still when the tree reaches the page shown after the reader scrolled', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: guides(10, 99), complete: false });
		cy.contains(byTestId('nav-link'), 'Guide 70').scrollIntoView();

		cy.contains(byTestId('nav-link'), 'Guide 70').then((link) => {
			const before = link[0].getBoundingClientRect().top;
			cy.hostSends({ type: 'tree', tree: [...fullTree(), ...guides(10, 99)], complete: true });
			currentPage().should('have.text', 'Architecture');
			cy.contains(byTestId('nav-link'), 'Guide 70').should((moved) => {
				expect(moved[0].getBoundingClientRect().top).to.be.closeTo(before, 1);
			});
		});
	});

	it('shows the landing page only once the whole tree has no README', () => {
		cy.openSite({ stream: '1' });
		cy.hostSends({ type: 'tree', tree: TREES.noReadme(), complete: false });
		cy.contains(byTestId('nav-folder'), 'Docs').should('be.visible');
		cy.get(byTestId('main')).should('contain.text', 'Looking for the home page…');

		cy.hostSends({ type: 'tree', tree: TREES.noReadme(), complete: true });
		cy.get(byTestId('landing')).should('be.visible');
	});

	it('shows the README as the home page once the tree reaches it', () => {
		cy.openSite({ stream: '1' });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	});

	it('shows the README the host found as the home page, until the tree is known to have none', () => {
		cy.openSite({ stream: '1' });
		cy.hostSends({ type: 'init', site: SITE, tree: [], complete: false, home: README_URI });
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
		cy.get(byTestId('history-back')).should('be.disabled');

		// Sent once so far, for the wait before the host named the README.
		cy.hostReceived('landing').should('have.length', 1);

		cy.hostSends({ type: 'tree', tree: TREES.noReadme(), complete: true });
		cy.get(byTestId('landing')).should('be.visible');
		cy.hostReceived('landing').should('have.length', 2);
	});

	it('keeps focus on the Home link while folders are added to the breadcrumbs', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.get(`${byTestId('breadcrumbs')} a`).focus();

		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.get(`${byTestId('breadcrumbs')} li`).should('have.length', 3);
		cy.get(`${byTestId('breadcrumbs')} a`).should('have.focus');
	});

	it('follows a link the host resolved late only while its page is still shown', () => {
		cy.openSite({ page: ARCHITECTURE });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');
		const shown = `file:///workspace-root/${ARCHITECTURE}`;
		const next = 'file:///workspace-root/getting-started.md';

		cy.hostSends({ type: 'goto', uri: README_URI, fromUri: next });
		cy.hostSends({ type: 'goto', uri: next, fromUri: shown });
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
		cy.hostReceived('navigate').should((sent) => {
			expect(sent.map(({ uri }) => uri)).to.deep.equal([shown, next]);
		});
	});

	it('says the search index is still being built, then shows the results', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		// A page the host has not answered for yet, which the search takes the place of.
		cy.get(byTestId('main')).invoke('attr', 'aria-busy', 'true');
		cy.get(byTestId('search-input')).type('scanner{enter}');
		cy.get(byTestId('main'))
			.should('contain.text', 'The search index is still being built.')
			.and('not.have.attr', 'aria-busy');

		const result = { uri: `file:///workspace-root/${ARCHITECTURE}`, title: 'Architecture', path: ARCHITECTURE };
		cy.hostSends({
			type: 'searchResults',
			query: 'scanner',
			results: [{ ...result, snippet: 'The scanner', ranges: [] }],
		});
		cy.get(byTestId('search-result')).should('have.length', 1).and('contain.text', 'Architecture');
	});

	it('shows a logo found after the page without loading the page again', () => {
		cy.openSite({ logo: '0', page: ARCHITECTURE });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');

		cy.hostSends({ type: 'site', site: { ...SITE, logoSrc: '/fixtures/logo.svg' } });
		cy.get(byTestId('brand-logo')).should('be.visible');
		cy.hostReceived('navigate').should('have.length', 1);
	});

	it('has no axe violations while the tree is loading', () => {
		cy.openSite({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');
		cy.a11yCheck();
	});
});
