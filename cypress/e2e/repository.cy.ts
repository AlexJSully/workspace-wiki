/**
 * A repository opened beside the workspace: nothing in its pages loads until the reader asks, and no
 * link in them is live.
 */
const ROOT = 'file:///workspace-root';
const ARCHITECTURE = 'docs/architecture.md';

/** Opens the harness as a repository, on a page. */
function openRepository(page?: string): void {
	cy.openReader({ source: 'repository', ...(page && { page }) });
}

describe('A repository', () => {
	it('opens on its README with its own tree, named after the repository and its branch', () => {
		openRepository();

		// The header, the page, and the navigation come from the repository.
		cy.get(byTestId('brand-name')).should('have.text', 'acme/docs@main');
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
		cy.get(byTestId('nav')).should('contain.text', 'Getting Started');

		// The tab is named after the page and the repository.
		cy.hostReceived('title').should((titles) => {
			expect(titles.at(-1)?.title).to.equal('README · acme/docs@main');
		});
	});

	it('follows a relative link to another of its pages', () => {
		// Open the repository.
		openRepository();

		// Follow a link in its README.
		cy.contains('.page-body a', 'getting started guide').click();

		// The page opens in the Docs Reader and not in a browser.
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
		cy.hostReceived('openExternal').should('be.empty');
	});

	it('offers GitHub in place of the buttons for a file VS Code could open', () => {
		// Open the repository.
		openRepository();

		// Press the one button the page has.
		cy.get(byTestId('open-preview')).should('have.text', 'View on GitHub').click();

		// The host is asked to open the page on GitHub.
		cy.get(byTestId('edit-source')).should('not.exist');
		cy.hostReceived('openOriginal').should('deep.equal', [
			{ type: 'openOriginal', uri: `${ROOT}/README.md`, mode: 'preview' },
		]);
	});

	it('says how many pages a search covered by title only', () => {
		// Search the repository.
		openRepository();
		cy.get(byTestId('search-input')).type('atlas{enter}');
		cy.get(byTestId('search-results'));

		// Answer that twelve pages were not read.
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

		// One warning names the repository.
		cy.get(byTestId('media-warning')).should('have.length', 1).and('contain.text', 'acme/docs@main');

		// Text stands in for each image and video.
		cy.get('.wiki-main').find('img, video, picture source, image').should('not.exist');
		cy.contains(byTestId('media-placeholder'), 'Image: Data flow');

		// Nothing has been asked for.
		cy.hostReceived('loadMedia').should('be.empty');
	});

	it('shows once asked for, except what is missing or on another site', () => {
		// Open a page that has media.
		openRepository(ARCHITECTURE);

		// Ask for it, which removes the warning.
		cy.get(byTestId('load-media')).click();

		cy.get(byTestId('media-warning')).should('not.exist');

		// An image of the repository is shown from the copy the host sent.
		cy.get('.page-body img[alt="Data flow"]').should(($image) => {
			const image = $image[0] as HTMLImageElement;
			expect(image.src).to.match(/^blob:/);
			expect(image.naturalWidth).to.equal(40);
		});

		// Text still stands in for a missing image, an image on another site, and a video.
		cy.contains(
			byTestId('media-placeholder'),
			'broken (not loaded: /workspace-root/docs/missing.png is not among the files that can be shown.)',
		);
		cy.contains(byTestId('media-placeholder'), 'Image: Badge');
		cy.contains(byTestId('media-placeholder'), 'Video');

		// One request named only the images of the repository.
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
		// Load the media of one page.
		openRepository(ARCHITECTURE);
		cy.get(byTestId('load-media')).click();
		cy.get('.page-body img');

		// The next page holds its own back.
		cy.hostSends({ type: 'goto', uri: `${ROOT}/src/diagram.svg` });
		cy.get(byTestId('media-warning')).should('exist');
		cy.get('.image-page img').should('not.exist');
		cy.get(byTestId('history-back')).click();

		// The first page shows its media at once, since the choice is saved for that page alone.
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

		// Styles and images inside drawings are removed.
		cy.get('#overlay').should('not.have.attr', 'style');
		cy.get('#inline-svg image').should('not.exist');

		// No attribute that loads a file is left.
		cy.get('.page-body [src], .page-body [srcset], .page-body [poster]').should('not.exist');
	});
});

describe('The links of a repository', () => {
	it('are not live, show their real address, and leave opening to the host', () => {
		// Open a page with a link whose text is not its address.
		openRepository(ARCHITECTURE);

		// Its tooltip shows the address, and a click follows nothing in the page.
		cy.contains('.page-body a', 'Safe text')
			.should('have.attr', 'href', '#')
			.and('have.attr', 'title', 'https://xn--pple-43d.com/')
			.click();

		// The host is asked to open the address.
		cy.hostReceived('openExternal').should('deep.equal', [
			{ type: 'openExternal', url: 'https://xn--pple-43d.com/', integrated: false },
		]);
	});

	it('cannot be written so that no address is shown, or so that the page covers the Docs Reader', () => {
		openRepository(ARCHITECTURE);

		// An address in the older form of an SVG link is removed, and its text stays.
		cy.contains('#old-svg text', 'Old').should('exist');
		cy.get('.page-body').then(($body) => {
			expect($body.html()).not.to.contain('https://example.com/old');
		});

		// A popover and a dialog become ordinary content of the page.
		cy.get('#popover-box').should('not.have.attr', 'popover');
		cy.get('#dialog-text').scrollIntoView().should('be.visible');
		cy.get('.page-body dialog').should('not.exist');
	});

	it('cannot be passed off as the workspace’s by a diagram', () => {
		openRepository(ARCHITECTURE);

		cy.diagram(1).find('.spoof').should('have.text', 'Spoof').and('not.have.attr', 'data-vscode-context');
	});

	it('inside a drawing go through the host too', () => {
		openRepository(ARCHITECTURE);

		cy.get('#inline-svg a').click({ force: true });

		cy.hostReceived('openExternal').should((posts) => {
			expect(posts.map(({ url }) => url)).to.deep.equal(['https://example.com/svg']);
		});
	});
});
