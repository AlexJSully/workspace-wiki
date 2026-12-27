/**
 * A repository opened beside the workspace: nothing in its pages loads until the reader asks, and no
 * link in them is live.
 */
const ROOT = 'file:///workspace-root';
const ARCHITECTURE = 'docs/architecture.md';

/** Opens the harness as a repository, on a page. */
function openRepository(page?: string): void {
	cy.openSite({ source: 'repository', ...(page && { page }) });
}

describe('A repository', () => {
	it('opens on its README with its own tree, named after the repository and its branch', () => {
		openRepository();

		cy.get(byTestId('brand-name')).should('have.text', 'acme/docs@main');
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
		cy.get(byTestId('nav')).should('contain.text', 'Getting Started');
		cy.hostReceived('title').should((titles) => {
			expect(titles.at(-1)?.title).to.equal('README · acme/docs@main');
		});
	});

	it('follows a relative link to another of its pages', () => {
		openRepository();

		cy.contains('.page-body a', 'getting started guide').click();

		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
		cy.hostReceived('openExternal').should('be.empty');
	});

	it('offers GitHub in place of the buttons for a file VS Code could open', () => {
		openRepository();

		cy.get(byTestId('open-preview')).should('have.text', 'View on GitHub').click();

		cy.get(byTestId('edit-source')).should('not.exist');
		cy.hostReceived('openOriginal').should('deep.equal', [
			{ type: 'openOriginal', uri: `${ROOT}/README.md`, mode: 'preview' },
		]);
	});

	it('says how many pages a search covered by title only', () => {
		openRepository();
		cy.get(byTestId('search-input')).type('atlas{enter}');
		cy.get(byTestId('search-results'));

		cy.hostSends({ type: 'searchResults', query: 'atlas', results: [], unread: 12 });

		cy.get(byTestId('search-unread')).should('contain.text', '12 pages');
	});

	it('passes the accessibility checks with its media held back', () => {
		openRepository(ARCHITECTURE);
		cy.get(byTestId('media-warning'));

		cy.a11yCheck();
	});
});

describe('The media of a repository', () => {
	it('stays out of the page until asked for, behind one warning', () => {
		openRepository(ARCHITECTURE);

		cy.get(byTestId('media-warning')).should('have.length', 1).and('contain.text', 'acme/docs@main');
		cy.get('.wiki-main').find('img, video, picture source, image').should('not.exist');
		cy.contains(byTestId('media-placeholder'), 'Image: Data flow');
		cy.hostReceived('loadMedia').should('be.empty');
	});

	it('shows once asked for, except what is missing or on another site', () => {
		openRepository(ARCHITECTURE);

		cy.get(byTestId('load-media')).click();

		cy.get(byTestId('media-warning')).should('not.exist');
		cy.get('.page-body img[alt="Data flow"]').should(($image) => {
			const image = $image[0] as HTMLImageElement;
			expect(image.src).to.match(/^blob:/);
			expect(image.naturalWidth).to.equal(40);
		});
		cy.contains(byTestId('media-placeholder'), 'broken (not loaded: It was not found.)');
		cy.contains(byTestId('media-placeholder'), 'Image: Badge');
		cy.contains(byTestId('media-placeholder'), 'Video');
		cy.hostReceived('loadMedia').should((requests) => {
			expect(requests).to.have.length(1);
			expect(requests[0].sources).to.deep.equal([
				'images/diagram.svg',
				'/docs/images/diagram.svg',
				'missing.png',
			]);
		});
	});

	it('is remembered for the page it was asked for on, and asked about again on the next', () => {
		openRepository(ARCHITECTURE);
		cy.get(byTestId('load-media')).click();
		cy.get('.page-body img');

		cy.hostSends({ type: 'goto', uri: `${ROOT}/src/diagram.svg` });
		cy.get(byTestId('media-warning')).should('exist');
		cy.get('.image-page img').should('not.exist');
		cy.get(byTestId('history-back')).click();

		cy.get('.page-body img[alt="Data flow"]');
		cy.get(byTestId('media-warning')).should('not.exist');
		cy.window()
			.its('__harness')
			.invoke('getState')
			.its('media')
			.should('deep.equal', [`${ROOT}/${ARCHITECTURE}`]);
	});

	it('cannot be loaded by the page’s own markup or styles', () => {
		openRepository(ARCHITECTURE);

		cy.get('#overlay').should('not.have.attr', 'style');
		cy.get('#inline-svg image').should('not.exist');
		cy.get('.page-body [src], .page-body [srcset], .page-body [poster]').should('not.exist');
	});
});

describe('The links of a repository', () => {
	it('are not live, show their real address, and leave opening to the host', () => {
		openRepository(ARCHITECTURE);

		cy.contains('.page-body a', 'Safe text')
			.should('have.attr', 'href', '#')
			.and('have.attr', 'title', 'https://xn--pple-43d.com/')
			.click();

		cy.hostReceived('openExternal').should('deep.equal', [
			{ type: 'openExternal', url: 'https://xn--pple-43d.com/', integrated: false },
		]);
	});

	it('cannot be written so that no address is shown, or so that the page covers the site', () => {
		openRepository(ARCHITECTURE);

		cy.contains('#old-svg text', 'Old').should('exist');
		cy.get('.page-body').then(($body) => {
			expect($body.html()).not.to.contain('https://example.com/old');
		});
		cy.get('#popover-box').should('not.have.attr', 'popover');
		cy.get('#dialog-text').scrollIntoView().should('be.visible');
		cy.get('.page-body dialog').should('not.exist');
	});

	it('cannot be passed off as the workspace’s by a diagram', () => {
		openRepository(ARCHITECTURE);

		cy.get('.page-body svg .spoof').should('have.text', 'Spoof').and('not.have.attr', 'data-vscode-context');
	});

	it('inside a drawing go through the host too', () => {
		openRepository(ARCHITECTURE);

		cy.get('#inline-svg a').click({ force: true });

		cy.hostReceived('openExternal').should((posts) => {
			expect(posts.map(({ url }) => url)).to.deep.equal(['https://example.com/svg']);
		});
	});
});
