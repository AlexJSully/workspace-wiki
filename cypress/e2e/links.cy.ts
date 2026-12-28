const ROOT = 'file:///workspace-root';

describe('Links', () => {
	beforeEach(() => {
		cy.openReader();
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
		cy.clearPosted();
	});

	it('opens an external link in the default browser on a left click', () => {
		cy.contains('a', 'Example site').click();
		cy.hostReceived('openExternal').should('deep.equal', [
			{ type: 'openExternal', url: 'https://example.com/docs', integrated: false },
		]);
	});

	it('keeps the click on a link from the window, where VS Code would open the link a second time', () => {
		cy.window().then((win) => win.addEventListener('click', cy.stub().as('windowClick')));

		cy.contains('a', 'Example site').click();

		cy.hostReceived('openExternal').should('have.length', 1);
		cy.get('@windowClick').should('not.have.been.called');
	});

	it('opens an external link in the integrated browser on a middle click', () => {
		cy.contains('a', 'Example site').trigger('auxclick', { button: 1 });
		cy.hostReceived('openExternal').should('deep.equal', [
			{ type: 'openExternal', url: 'https://example.com/docs', integrated: true },
		]);
	});

	it('follows a link to another page in the same tab', () => {
		// Click the link, which the host resolves.
		cy.contains('a', 'getting started guide').click();
		cy.hostReceived('openLink').should('deep.equal', [
			{ type: 'openLink', href: 'getting-started.md', fromUri: `${ROOT}/README.md`, newTab: false },
		]);

		// The page it leads to replaces this one.
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
	});

	it('lands on the heading a link names', () => {
		// Follow a link to a heading of another page.
		cy.contains('a', 'Architecture overview').click();
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');

		// That heading is near the top of the window.
		cy.get('#overview').should(($heading) => {
			expect($heading[0].getBoundingClientRect().top).to.be.lessThan(200);
		});
	});

	it('opens a folder link on its index page', () => {
		// Click the link, which the host resolves.
		cy.contains('a', 'The docs folder').click();
		cy.hostReceived('openLink').should('deep.equal', [
			{ type: 'openLink', href: 'docs/', fromUri: `${ROOT}/README.md`, newTab: false },
		]);

		// The index page of the folder is shown.
		cy.get(byTestId('page-title')).should('have.text', 'Index');
	});

	it('lands on a heading whose id the Docs Reader layout also uses', () => {
		// Open the page that has a heading with the id `main`.
		cy.contains('a', 'getting started guide').click();
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');

		// Follow the link to it.
		cy.contains('a', 'go to Main').click();

		// The heading is highlighted, and the main area of the Docs Reader is not.
		cy.get(`${byTestId('page-body')} h2#main`).should('have.class', 'target-flash');
		cy.get(byTestId('main')).should('have.attr', 'id', 'WikiMain');
		cy.get(byTestId('main')).should('not.have.class', 'target-flash');
	});

	it('opens a page link in a new tab on a middle click or Ctrl+click', () => {
		// Click the same link both ways.
		cy.contains('a', 'getting started guide').trigger('auxclick', { button: 1 });
		cy.contains('a', 'getting started guide').click({ ctrlKey: true });

		// Each click asks the host for a new tab.
		cy.hostReceived('openLink').should('deep.equal', [
			{ type: 'openLink', href: 'getting-started.md', fromUri: `${ROOT}/README.md`, newTab: true },
			{ type: 'openLink', href: 'getting-started.md', fromUri: `${ROOT}/README.md`, newTab: true },
		]);

		// The page in this tab stays.
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	});

	it('scrolls to an anchor on the same page without asking the host', () => {
		cy.contains('a', 'Jump to install').click();
		cy.hostReceived('openLink').should('have.length', 0);
		cy.hostReceived('navigate').should('have.length', 0);
	});

	it('does not turn a script URL into a link', () => {
		// The text of the link is kept.
		cy.get(byTestId('page-body')).should('contain.text', 'A script link');

		// No link is made of it.
		cy.contains('a', 'A script link').should('not.exist');
		cy.get(`${byTestId('page-body')} a[href^="javascript:" i]`).should('not.exist');
	});

	it('opens a nav page in a new tab on a middle click', () => {
		cy.contains(byTestId('nav-link'), 'Getting Started').trigger('auxclick', { button: 1 });
		cy.hostReceived('openInNewTab').should('deep.equal', [
			{ type: 'openInNewTab', uri: `${ROOT}/getting-started.md` },
		]);
	});

	it('opens the original file in the editor on a double click in the nav', () => {
		cy.contains(byTestId('nav-link'), 'Getting Started').dblclick();
		cy.hostReceived('openOriginal').should('deep.equal', [
			{ type: 'openOriginal', uri: `${ROOT}/getting-started.md`, mode: 'editor' },
		]);
	});

	it('opens the original file from the page buttons', () => {
		// Press both buttons.
		cy.get(byTestId('open-preview')).click();
		cy.get(byTestId('edit-source')).click();

		// Each asks the host for its own view of the file.
		cy.hostReceived('openOriginal').should('deep.equal', [
			{ type: 'openOriginal', uri: `${ROOT}/README.md`, mode: 'preview' },
			{ type: 'openOriginal', uri: `${ROOT}/README.md`, mode: 'editor' },
		]);
	});

	it('gives every page and link the context its right-click menu needs', () => {
		// A page in the navigation carries its address.
		cy.contains(byTestId('nav-link'), 'Getting Started')
			.invoke('attr', 'data-vscode-context')
			.then((json) => JSON.parse(json as string))
			.should('deep.equal', {
				webviewSection: 'doc',
				uri: `${ROOT}/getting-started.md`,
				preventDefaultContextMenuItems: true,
			});

		// A link to a page carries its address as written and the page it is on.
		cy.contains('a', 'getting started guide')
			.invoke('attr', 'data-vscode-context')
			.then((json) => JSON.parse(json as string))
			.should('deep.equal', {
				webviewSection: 'doc',
				href: 'getting-started.md',
				fromUri: `${ROOT}/README.md`,
				preventDefaultContextMenuItems: true,
			});

		// A link to another site carries its URL.
		cy.contains('a', 'Example site')
			.invoke('attr', 'data-vscode-context')
			.then((json) => JSON.parse(json as string))
			.should('deep.equal', {
				webviewSection: 'external',
				href: 'https://example.com/docs',
				preventDefaultContextMenuItems: true,
			});

		// A link within the page has no menu of its own.
		cy.contains('a', 'Jump to install').should('not.have.attr', 'data-vscode-context');
	});
});
