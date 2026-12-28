const ROOT = 'file:///workspace-root';

/**
 * Has the browser report another operating system.
 *
 * @param platform What `navigator.platform` returns
 */
function usePlatform(platform: string): void {
	cy.window().then((win) => {
		Object.defineProperty(win.navigator, 'platform', { value: platform });
	});
}

describe('Navigation', () => {
	it('lists the tree in the order the sidebar uses, with folders collapsed', () => {
		cy.openReader();
		cy.get(`${byTestId('nav')} > .nav-list > .nav-item`).should('have.length', 4);
		cy.get(`${byTestId('nav')} > .nav-list > .nav-item`)
			.then((items) => [...items].map((item) => item.querySelector('.nav-label')?.textContent))
			.should('deep.equal', ['README', 'Getting Started', 'Docs', 'Src']);
		cy.get(byTestId('nav-folder')).first().should('have.attr', 'aria-expanded', 'false');
	});

	it('opens on the root README as the home page', () => {
		cy.openReader();

		// The Docs Reader asks the host for the README and shows it.
		cy.hostReceived('navigate').should('deep.equal', [{ type: 'navigate', uri: `${ROOT}/README.md` }]);
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');

		// The navigation marks it as the current page, and the tab is named after it.
		cy.get(`${byTestId('nav-link')}[aria-current="page"]`).should('have.text', 'README');
		cy.hostReceived('title').its(0).should('deep.equal', { type: 'title', title: 'README' });
	});

	it('expands a folder and opens a page from it, with breadcrumbs', () => {
		// Open a folder, then a page in it.
		cy.openReader();
		cy.contains(byTestId('nav-folder'), 'Docs').click().should('have.attr', 'aria-expanded', 'true');
		cy.contains(byTestId('nav-link'), 'Architecture').click();

		// The page is asked for by its address and shown.
		cy.hostReceived('navigate')
			.its(1)
			.should('deep.equal', { type: 'navigate', uri: `${ROOT}/docs/architecture.md` });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');

		// The breadcrumbs and the path say where it sits.
		cy.get(`${byTestId('breadcrumbs')} li`)
			.then((items) => [...items].map((item) => item.textContent))
			.should('deep.equal', ['Home', 'Docs', 'Architecture']);
		cy.get(byTestId('page-path')).should('have.text', 'docs/architecture.md');
	});

	it('collapses an open folder again', () => {
		cy.openReader();
		cy.contains(byTestId('nav-folder'), 'Src').click().click().should('have.attr', 'aria-expanded', 'false');
		cy.contains(byTestId('nav-link'), 'Doc').should('not.be.visible');
	});

	it('goes back and forward through visited pages', () => {
		// Start on the home page, with no history to go back to.
		cy.openReader();
		cy.get(byTestId('history-back')).should('be.disabled');

		// Visit a second page.
		cy.contains(byTestId('nav-link'), 'Getting Started').click();
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');

		// Go back, then forward, with the header buttons.
		cy.get(byTestId('history-back')).should('be.enabled').click();
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
		cy.get(byTestId('history-forward')).click();
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');

		// Go back again with the keyboard.
		cy.get('body').type('{alt}{leftArrow}');
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	});

	// Chromebooks report a Linux platform.
	[
		{ platform: 'MacIntel', does: 'leaves Alt+Arrow to the search field', opened: [] },
		{ platform: 'Win32', does: 'goes back and forward', opened: ['README.md', 'getting-started.md'] },
		{ platform: 'Linux x86_64', does: 'goes back and forward', opened: ['README.md', 'getting-started.md'] },
	].forEach(({ platform, does, opened }) => {
		it(`${does} while typing a search on ${platform}`, () => {
			// Visit three pages and go back one, so there is history on both sides.
			cy.openReader();
			usePlatform(platform);
			cy.contains(byTestId('nav-link'), 'Getting Started').click();
			cy.get(byTestId('brand')).click();
			cy.get(byTestId('history-back')).click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
			cy.clearPosted();

			// Press both shortcuts from inside the search field.
			cy.get(byTestId('search-input')).type('two words{alt}{leftArrow}');
			cy.get(byTestId('search-input')).type('{alt}{rightArrow}').should('have.focus');

			// Only a platform that uses Alt+Arrow for history opens pages.
			cy.hostReceived('navigate').should((sent) => {
				expect(sent.map(({ uri }) => uri)).to.deep.equal(opened.map((path) => `${ROOT}/${path}`));
			});
		});
	});

	it('goes back from the results of a search, even where Alt+Arrow belongs to the search field', () => {
		// Search, which moves the focus out of the field and onto the results.
		cy.openReader();
		usePlatform('MacIntel');
		cy.get(byTestId('search-input')).type('scanner{enter}');

		// Go back from there with the keyboard.
		cy.contains('.page-title', 'Results for').should('have.focus').type('{alt}{leftArrow}');
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	});

	it('opens on the page "Open in Docs Reader" names and expands its folder', () => {
		cy.openReader({ page: 'src/doc.go' });

		// The page named is shown.
		cy.get(byTestId('page-title')).should('have.text', 'Doc');

		// Its folder is open and it is marked as the current page.
		cy.contains(byTestId('nav-folder'), 'Src').should('have.attr', 'aria-expanded', 'true');
		cy.get(`${byTestId('nav-link')}[aria-current="page"]`).should('have.text', 'Doc');
	});

	it('moves to a page the host sends it to', () => {
		// Wait for the home page.
		cy.openReader();
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');

		// Have the host send the Docs Reader to another page.
		cy.hostSends({ type: 'goto', uri: `${ROOT}/getting-started.md` });
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
	});

	it('lists the top-level sections when there is no README', () => {
		// The landing page lists each section, and one is opened.
		cy.openReader({ fixture: 'noReadme' });
		cy.get(byTestId('landing')).within(() => {
			cy.get('.page-title').should('have.text', 'Atlas');
			cy.get('.landing-link').should('have.length', 3);
			cy.contains('.landing-link', 'Docs').click();
		});

		// A folder opens on its first page.
		cy.get(byTestId('page-title')).should('have.text', 'API reference');
	});

	it('explains what to do when no documents are found', () => {
		cy.openReader({ fixture: 'empty' });
		cy.get(byTestId('landing')).should('contain.text', 'No documents match your Workspace Wiki settings yet');
		cy.get(byTestId('nav')).should('contain.text', 'No documents found.');
	});

	it('shows the host error for a page that cannot be read', () => {
		cy.openReader();
		cy.hostSends({ type: 'goto', uri: `${ROOT}/missing.md` });
		cy.get(byTestId('page-error')).should('contain.text', 'This page is not part of the wiki.');
	});

	[
		{ width: 1280, page: 'docs/architecture.md' },
		{ width: 900, page: 'docs/architecture.md' },
		{ width: 400, page: 'docs/architecture.md' },
	].forEach(({ width, page }) => {
		it(`fits a ${width}px window without scrolling sideways`, () => {
			// Open a page with a diagram, which is as wide as it gets once drawn.
			cy.viewport(width, 800);
			cy.openReader({ page });
			cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');

			// Nothing is wider than the window.
			cy.document().should((doc) => {
				expect(doc.documentElement.scrollWidth).to.be.at.most(width);
				expect(doc.body.scrollWidth).to.be.at.most(width);
			});
		});
	});

	it('collapses the navigation into a toggle on a narrow window', () => {
		// A narrow window hides the navigation.
		cy.viewport(600, 800);
		cy.openReader();
		cy.get(byTestId('nav')).should('not.be.visible');

		// The toggle shows it.
		cy.get(byTestId('nav-toggle')).click().should('have.attr', 'aria-expanded', 'true');
		cy.get(byTestId('nav')).should('be.visible');

		// Choosing a page hides it again.
		cy.contains(byTestId('nav-link'), 'Getting Started').click();
		cy.get(byTestId('nav')).should('not.be.visible');
	});
});
