import type { ReaderNode } from '@docsReader/protocol';
import { TREES, file, fullTree, pages } from '../../src/docsReader/webview/harness/fixtures';

const ARCHITECTURE = 'docs/architecture.md';
const README_URI = 'file:///workspace-root/README.md';
const READER = { name: 'Atlas', theme: 'vscode' as const, customCss: [], searchShortcut: true };

/** The first top-level entries of the fixture tree: the README, and the docs folder down to one page. */
function firstBatch(): ReaderNode[] {
	const [readme, ...rest] = fullTree();
	const docs = rest.find((node) => node.path === 'docs')!;
	return [readme, { ...docs, children: docs.children?.filter((node) => node.path === ARCHITECTURE) }];
}

/** Top-level pages, enough of them to make the navigation scroll. */
function guides(from: number, to: number): ReaderNode[] {
	return Array.from({ length: to - from + 1 }, (_, index) =>
		file(`guide-${from + index}.md`, `Guide ${from + index}`),
	);
}

const currentPage = () => cy.get(`${byTestId('nav-link')}[aria-current="page"]`);

describe('Loading the tree in batches', () => {
	it('shows the page first, then grows the navigation around it', () => {
		// The page is shown before any of the tree has arrived.
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');
		cy.get(byTestId('nav')).should('have.text', 'Loading pages…');
		cy.get(byTestId('nav-link')).should('not.exist');

		// The first batch adds the folder the page is in.
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		currentPage().should('have.text', 'Architecture').and('be.visible');
		cy.get(byTestId('nav')).should('contain.text', 'Loading pages…');
		cy.get(`${byTestId('breadcrumbs')} li`).should('have.length', 3);

		// The last batch completes the tree without asking for the page again.
		cy.hostSends({ type: 'tree', tree: fullTree(), complete: true });
		cy.contains(byTestId('nav-link'), 'Getting Started').should('be.visible');
		currentPage().should('have.text', 'Architecture').and('be.visible');
		cy.get(byTestId('nav')).should('not.contain.text', 'Loading pages…');
		cy.hostReceived('navigate').should('have.length', 1);
	});

	it('keeps focus, and a folder the reader closed, as they are', () => {
		// Close the folder of the page shown and leave the focus on it.
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.contains(byTestId('nav-folder'), 'Docs').click();
		cy.contains(byTestId('nav-folder'), 'Docs').focus();

		// The rest of the tree changes neither.
		cy.hostSends({ type: 'tree', tree: fullTree(), complete: true });
		cy.contains(byTestId('nav-link'), 'Getting Started').should('be.visible');
		cy.contains(byTestId('nav-folder'), 'Docs').should('have.focus').and('have.attr', 'aria-expanded', 'false');
	});

	it('leaves the focus in an editor beside the Docs Reader when the tree arrives', () => {
		// Focus a folder, then have the window lose the focus to an editor.
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.contains(byTestId('nav-folder'), 'Docs').focus();
		cy.document().then((doc) => cy.stub(doc, 'hasFocus').returns(false));

		// The tree is drawn again without taking the focus back.
		cy.hostSends({ type: 'tree', tree: fullTree(), complete: true });
		cy.contains(byTestId('nav-link'), 'Getting Started').should('be.visible');
		cy.contains(byTestId('nav-folder'), 'Docs').should('not.have.focus');
	});

	it('holds the entries in view still while pages are added above them', () => {
		// Scroll the navigation to a page in the middle of a long list.
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: guides(40, 99), complete: false });
		cy.contains(byTestId('nav-link'), 'Guide 70').scrollIntoView();

		// Add thirty pages above it, and it stays where it was.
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
		// Scroll the navigation before it lists the page shown.
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: guides(10, 99), complete: false });
		cy.contains(byTestId('nav-link'), 'Guide 70').scrollIntoView();

		// Add the page shown, and the navigation does not scroll to it.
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
		// A partial tree without a README is not proof there is none.
		cy.openReader({ stream: '1', fixture: 'noReadme' });
		cy.hostSends({ type: 'tree', tree: TREES.noReadme(), complete: false });
		cy.contains(byTestId('nav-folder'), 'Docs').should('be.visible');
		cy.get(byTestId('main')).should('contain.text', 'Looking for the home page…');

		// The complete tree is.
		cy.hostSends({ type: 'tree', tree: TREES.noReadme(), complete: true });
		cy.get(byTestId('landing')).should('be.visible');
	});

	it('shows the README as the home page once the tree reaches it', () => {
		// The host names no README when it finds none at the top of the workspace.
		cy.openReader({ stream: '1', fixture: 'noReadme' });
		cy.get(byTestId('main')).should('contain.text', 'Looking for the home page…');

		// The Docs Reader asks for the README of the first batch and shows it.
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.hostReceived('navigate').should('deep.equal', [{ type: 'navigate', uri: README_URI }]);
		cy.hostSends({ type: 'page', page: pages('http://localhost:5179').get(README_URI)! });
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	});

	it('shows the README the host found as the home page, until the tree is known to have none', () => {
		// The host finds the README before it has a tree.
		cy.openReader({ stream: '1' });
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
		cy.get(byTestId('history-back')).should('be.disabled');
		cy.hostReceived('landing').should('be.empty');

		// The complete tree has no README, so the landing page takes its place.
		cy.hostSends({ type: 'tree', tree: TREES.noReadme(), complete: true });
		cy.get(byTestId('landing')).should('be.visible');
		cy.hostReceived('landing').should('have.length', 1);
	});

	it('keeps focus on the Home link while folders are added to the breadcrumbs', () => {
		// Focus the Home link while the tree is still unknown.
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.get(`${byTestId('breadcrumbs')} a`).focus();

		// The first batch adds the folder to the breadcrumbs around it.
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.get(`${byTestId('breadcrumbs')} li`).should('have.length', 3);
		cy.get(`${byTestId('breadcrumbs')} a`).should('have.focus');
	});

	it('follows a link the host resolved late only while its page is still shown', () => {
		// Wait for the page whose links are followed.
		cy.openReader({ page: ARCHITECTURE });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');
		const shown = `file:///workspace-root/${ARCHITECTURE}`;
		const next = 'file:///workspace-root/getting-started.md';

		// The first answer is for a page no longer shown, and the second is for this one.
		cy.hostSends({ type: 'goto', uri: README_URI, fromUri: next });
		cy.hostSends({ type: 'goto', uri: next, fromUri: shown });

		// Only the second is followed.
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
		cy.hostReceived('navigate').should((sent) => {
			expect(sent.map(({ uri }) => uri)).to.deep.equal([shown, next]);
		});
	});

	it('says the search index is still being built, then shows the results', () => {
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		// A page the host has not answered for yet, which the search takes the place of.
		cy.get(byTestId('main')).invoke('attr', 'aria-busy', 'true');

		// Search while the host is still reading files.
		cy.get(byTestId('search-input')).type('scanner{enter}');
		cy.get(byTestId('main'))
			.should('contain.text', 'The search index is still being built.')
			.and('not.have.attr', 'aria-busy');

		// The host answers once it has read them.
		const result = { uri: `file:///workspace-root/${ARCHITECTURE}`, title: 'Architecture', path: ARCHITECTURE };
		cy.hostSends({
			type: 'searchResults',
			query: 'scanner',
			results: [{ ...result, snippet: 'The scanner', ranges: [] }],
		});
		cy.get(byTestId('search-result')).should('have.length', 1).and('contain.text', 'Architecture');
	});

	it('shows a logo found after the page without loading the page again', () => {
		// Open a page with no logo in the header.
		cy.openReader({ logo: '0', page: ARCHITECTURE });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');

		// The logo arrives, and the page is not asked for again.
		cy.hostSends({ type: 'reader', reader: { ...READER, logoSrc: '/fixtures/logo.svg' } });
		cy.get(byTestId('brand-logo')).should('be.visible');
		cy.hostReceived('navigate').should('have.length', 1);
	});

	it('has no axe violations while the tree is loading', () => {
		cy.openReader({ stream: '1', page: ARCHITECTURE });
		cy.hostSends({ type: 'tree', tree: firstBatch(), complete: false });
		cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');
		cy.a11yCheck();
	});
});
