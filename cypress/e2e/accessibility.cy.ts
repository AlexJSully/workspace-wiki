import { EVERY_TOKEN } from '../support/samples';

const ROOT = 'file:///workspace-root';

/**
 * Emulates operating system display settings, such as forced colours.
 *
 * @param settings Media features and their values; none returns to the defaults
 */
function emulateMedia(settings: Record<string, string> = {}): void {
	const features = Object.entries(settings).map(([name, value]) => ({ name, value }));
	cy.wrap(null, { log: false }).then(() =>
		Cypress.automation('remote:debugger:protocol', {
			command: 'Emulation.setEmulatedMedia',
			params: { features },
		}),
	);
}

/** Checks that an element is at least 24 by 24 CSS pixels. */
function expectTargetSize($element: JQuery<HTMLElement>): void {
	const { width, height } = $element[0].getBoundingClientRect();
	expect(width, 'width').to.be.at.least(24);
	expect(height, 'height').to.be.at.least(24);
}

/**
 * Builds a check that a mark drawn with a pseudo-element shows against the page.
 *
 * @param pseudo The pseudo-element, such as `::before`
 * @returns The check of the element it belongs to
 */
function expectVisibleMark(pseudo: string): ($element: JQuery<HTMLElement>) => void {
	return ($element) => {
		const mark = getComputedStyle($element[0], pseudo);
		const page = getComputedStyle($element[0].ownerDocument.querySelector('.wiki')!);
		expect(mark.display, 'display').not.to.equal('none');
		expect(mark.backgroundColor, 'colour').not.to.equal(page.backgroundColor);
	};
}

describe('Accessibility', () => {
	const looks = [
		{ theme: 'vscode', vscode: 'light' },
		{ theme: 'vscode', vscode: 'dark' },
		{ theme: 'vscode', vscode: 'light2026' },
		{ theme: 'vscode', vscode: 'dark2026' },
		{ theme: 'vscode', vscode: 'hc' },
		{ theme: 'vscode', vscode: 'hcLight' },
		{ theme: 'paper', vscode: 'light' },
		{ theme: 'slate', vscode: 'light' },
		{ theme: 'lagoon', vscode: 'light' },
	];

	describe('axe', () => {
		looks.forEach(({ theme, vscode }) => {
			it(`has no violations on a page in the ${theme} theme over a ${vscode} VS Code theme`, () => {
				cy.openReader({ theme, vscode, page: 'docs/architecture.md' });
				cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');
				cy.a11yCheck();
			});

			it(`has no violations on code, tables, and open suggestions in the ${theme} theme over a ${vscode} VS Code theme`, () => {
				// Show every kind of code, a table, and a diagram that cannot be drawn.
				cy.openReader({ theme, vscode });
				cy.showMarkdown(`${EVERY_TOKEN}\n\`\`\`mermaid\nnot a diagram\n\`\`\`\n`);
				cy.get('.mermaid-error', { timeout: 15000 }).should('exist');

				// Open the suggestions over them and select one.
				cy.get(byTestId('search-input')).type('a{downArrow}');
				cy.get('.suggestion[aria-selected="true"]').should('be.visible');

				// Check it all at once.
				cy.a11yCheck();
			});
		});

		[640, 320].forEach((width) => {
			it(`has no violations in a ${width}px window with the outline and navigation open`, () => {
				// Open the outline.
				cy.viewport(width, 800);
				cy.openReader({ page: 'docs/architecture.md' });
				cy.get(`${byTestId('toc')} summary`).click();
				cy.get('.toc-link').first().should('be.visible');

				// Open the navigation over the page.
				cy.get(byTestId('nav-toggle')).click();
				cy.get(byTestId('nav')).should('be.visible');

				// Check both open.
				cy.a11yCheck();
			});
		});

		it('has no violations on the search results', () => {
			cy.openReader();
			cy.get(byTestId('search-input')).type('scanner{enter}');
			cy.get(byTestId('search-result')).should('exist');
			cy.a11yCheck();
		});

		it('has no violations on the landing page', () => {
			cy.openReader({ fixture: 'noReadme' });
			cy.get(byTestId('landing')).should('exist');
			cy.a11yCheck();
		});
	});

	describe('focus', () => {
		it('moves to the title of the page a link in the page opens', () => {
			cy.openReader();
			cy.contains('.page-body a', 'getting started').focus().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started').and('have.focus');
		});

		it('moves to the title of the page a search result opens', () => {
			// Search and open the first result.
			cy.openReader();
			cy.get(byTestId('search-input')).type('node.js{enter}');
			cy.get('.result-title').first().focus().click();

			// The focus is on the page it opened.
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started').and('have.focus');
		});

		it('moves to the title of the home page from the breadcrumbs', () => {
			cy.openReader({ page: 'docs/architecture.md' });
			cy.get(`${byTestId('breadcrumbs')} a`)
				.focus()
				.click();
			cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs').and('have.focus');
		});

		it('stays in the page when a save renders it again', () => {
			// Focus a link in the page.
			cy.openReader();
			cy.contains('.page-body a', 'getting started').focus();

			// A save removes that link, so the title takes the focus.
			cy.showMarkdown('# Saved\n');
			cy.get(byTestId('page-title')).should('have.text', 'Saved').and('have.focus');
		});

		it('is not taken from an editor beside the Docs Reader when a save renders the page again', () => {
			// Focus a link, then have the window lose the focus to an editor.
			cy.openReader();
			cy.contains('.page-body a', 'getting started').focus();
			cy.document().then((doc) => cy.stub(doc, 'hasFocus').returns(false));

			// A save renders the page again without taking the focus back.
			cy.showMarkdown('# Saved\n');
			cy.get(byTestId('page-title')).should('have.text', 'Saved').and('not.have.focus');
		});

		it('stays on the navigation entry that opens a page', () => {
			cy.openReader();
			cy.contains(byTestId('nav-link'), 'Getting Started').focus().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
			cy.contains(byTestId('nav-link'), 'Getting Started').should('have.focus');
		});

		[
			{ from: 'the outline', link: '.toc-link:contains("Install")' },
			{ from: 'the page', link: '.page-body a:contains("Jump to install")' },
		].forEach(({ from, link }) => {
			it(`moves to the heading an anchor link in ${from} names`, () => {
				cy.openReader();
				cy.get(link).focus().click();
				cy.get('#install').should('have.focus');
			});
		});

		it('moves to a bare anchor, which cannot take the focus on its own', () => {
			// Show a page with a link to an anchor that holds no text.
			cy.openReader();
			cy.showMarkdown('# Anchors\n\n[To the spot](#spot)\n\n<a id="spot"></a>The spot\n');

			// Follow the link.
			cy.contains('.page-body a', 'To the spot').focus().click();
			cy.get('#spot').should('have.focus');
		});

		it('moves from the outline to the title of the page that replaces its page', () => {
			// Visit a second page and focus its outline.
			cy.openReader();
			cy.contains(byTestId('nav-link'), 'Getting Started').click();
			cy.contains('.toc-link', 'First run').focus().type('{alt}{leftArrow}');

			// Going back replaces the outline, so the title takes the focus.
			cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs').and('have.focus');
		});

		it('moves to the title of the page a suggestion opens', () => {
			cy.openReader();
			cy.get(byTestId('search-input')).type('getting');
			cy.get('.suggestion-link').first().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started').and('have.focus');
		});

		it('moves to the heading a link to another page names', () => {
			cy.openReader();
			cy.contains('.page-body a', 'Architecture overview').focus().click();
			cy.get('#overview').should('have.focus');
		});

		it('moves to the page body when loading the media removes the warning', () => {
			// Press the button in the warning, which removes them both.
			cy.openReader({ source: 'repository', page: 'docs/architecture.md' });
			cy.get(byTestId('load-media')).focus().click();

			// The focus is on what the warning was about.
			cy.get(byTestId('page-body')).should('have.focus');
		});

		it('moves to the other history button when the one used turns itself off', () => {
			// Visit a second page, so there is one page to go back to.
			cy.openReader();
			cy.contains(byTestId('nav-link'), 'Getting Started').click();

			// Going back turns the back button off and moves the focus to the forward button.
			cy.get(byTestId('history-back')).focus().click().should('be.disabled');

			// Going forward does the reverse.
			cy.get(byTestId('history-forward')).should('have.focus').click().should('be.disabled');
			cy.get(byTestId('history-back')).should('have.focus');
		});

		[
			{ action: 'Escape closes it', close: () => cy.focused().type('{esc}') },
			{ action: 'a page is chosen', close: () => cy.focused().click() },
		].forEach(({ action, close }) => {
			it(`returns to the toggle of the narrow navigation when ${action}`, () => {
				// Open the navigation of a narrow window and focus a page in it.
				cy.viewport(600, 800);
				cy.openReader();
				cy.get(byTestId('nav-toggle')).click();
				cy.contains(byTestId('nav-link'), 'Getting Started').focus().should('have.focus');

				// Close it.
				close();

				// The focus is on the toggle that opened it.
				cy.get(byTestId('nav')).should('not.be.visible');
				cy.get(byTestId('nav-toggle')).should('have.focus');
			});
		});

		it('keeps the navigation toggle a Tab stop after a page is chosen in a window made wide', () => {
			// Open the navigation in a narrow window, then widen the window.
			cy.viewport(600, 800);
			cy.openReader();
			cy.get(byTestId('nav-toggle')).click();
			cy.viewport(1280, 800);

			// Choose a page, which closes the navigation while its toggle is hidden.
			cy.contains(byTestId('nav-link'), 'Getting Started').focus().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started');

			// Narrow the window again, and the toggle can be reached.
			cy.viewport(600, 800);
			cy.get(byTestId('nav-toggle')).should('be.visible').and('have.prop', 'tabIndex', 0);
		});

		it('skips the navigation with the first Tab stop', () => {
			// Wait for the page.
			cy.openReader({ page: 'docs/architecture.md' });
			cy.get(byTestId('page-title')).should('have.text', 'Architecture');

			// Press Tab once, then follow the link it reaches.
			cy.press(Cypress.Keyboard.Keys.TAB);
			cy.focused().should('have.text', 'Skip to content').and('be.visible').click();

			// The focus has passed the navigation.
			cy.get(byTestId('page-title')).should('have.focus');
		});

		it('brings the title back into view when skipping to it from further down the page', () => {
			// Scroll to the end of a page.
			cy.openReader({ page: 'docs/architecture.md' });
			cy.get(byTestId('page-title')).should('have.text', 'Architecture');
			cy.get(byTestId('main')).scrollTo('bottom');

			// Skip to the content.
			cy.get('.skip-link').focus().click();

			// The title has the focus and is inside the visible part of the page.
			cy.get(byTestId('page-title'))
				.should('have.focus')
				.and(($title) => {
					const main = $title.closest('main')[0].getBoundingClientRect();
					const title = $title[0].getBoundingClientRect();
					expect(title.top).to.be.at.least(main.top);
					expect(title.bottom).to.be.at.most(main.bottom);
				});
		});

		it('shows a white ring on the teal header', () => {
			cy.openReader({ theme: 'lagoon' });
			cy.get(byTestId('brand'))
				.focus()
				.should('have.css', 'outline-color', 'rgb(255, 255, 255)')
				.and('have.css', 'outline-style', 'solid')
				.and('have.css', 'outline-width', '2px');
		});

		it('stops at a diagram only when it holds a link', () => {
			// Show one diagram without a link and one with a link.
			cy.openReader();
			cy.showMarkdown(
				[
					'# Diagrams',
					'```mermaid\nflowchart LR\n  A --> B\n```',
					'```mermaid\nflowchart LR\n  A --> B\n  click A href "https://example.com"\n```',
				].join('\n\n'),
			);
			cy.get('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).should('have.length', 2);

			// Tab passes over the first and stops at the second.
			cy.get('pre.mermaid iframe').eq(0).should('have.attr', 'tabindex', '-1');
			cy.get('pre.mermaid iframe').eq(1).should('not.have.attr', 'tabindex');
		});
	});

	describe('names, roles, and announcements', () => {
		it('makes code and tables a named Tab stop only while they scroll', () => {
			// Show code and a table wider than the page.
			cy.openReader();
			cy.showMarkdown(EVERY_TOKEN);

			// Each one that scrolls is a Tab stop with a name.
			cy.get('.table-scroll')
				.should('have.attr', 'tabindex', '0')
				.and('have.attr', 'aria-label', 'Scrollable table');
			cy.get('.code-block')
				.first()
				.should('have.attr', 'tabindex', '0')
				.and('have.attr', 'role', 'group')
				.and('have.attr', 'aria-label', 'Scrollable code');

			// Code that fits is not.
			cy.get('.code-block').eq(1).should('not.have.attr', 'tabindex');

			// Widen the page until the long code fits too.
			cy.viewport(4000, 800);
			cy.get('.wiki').invoke('attr', 'style', '--wiki-content-width: 200rem');
			cy.get('.code-block').first().should('not.have.attr', 'tabindex');
			cy.get('.code-block').first().should('not.have.attr', 'role');
		});

		it('makes code a Tab stop when a wider font makes it scroll', () => {
			// Show code that fits.
			cy.openReader();
			cy.showMarkdown('# Code\n\n```ts\nexport const answer = 42;\n```\n');
			cy.get('.code-block').should('not.have.attr', 'tabindex');

			// Widen its letters until it scrolls.
			cy.get('.code-block code').invoke('css', 'letter-spacing', '4em');
			cy.get('.code-block').should('have.attr', 'tabindex', '0');
		});

		it('keeps the role and name a document gives its own preformatted text', () => {
			// Show two text drawings that have a role and a name, one of them too wide for the page.
			const drawing = (id: string, text: string) =>
				`<pre id="${id}" role="img" aria-label="Client and server">${text}</pre>`;
			cy.openReader();
			cy.showMarkdown(`# Drawings\n\n${drawing('fits', 'a')}\n\n${drawing('scrolls', 'a-'.repeat(300))}\n`);

			// Only the wide one is a Tab stop.
			cy.get('#scrolls').should('have.attr', 'tabindex', '0');
			cy.get('#fits').should('not.have.attr', 'tabindex');

			// Both keep the role and the name they were given.
			['#fits', '#scrolls'].forEach((id) => {
				cy.get(id).should('have.attr', 'role', 'img').and('have.attr', 'aria-label', 'Client and server');
			});
		});

		it('announces the page shown and names the document after it', () => {
			// Open another page.
			cy.openReader();
			cy.contains(byTestId('nav-link'), 'Getting Started').click();

			// A screen reader hears its title, which also names the document.
			cy.get('[role="status"]').should('have.length', 1).and('have.text', 'Getting Started');
			cy.title().should('equal', 'Getting Started');
		});

		it('announces the page shown when the last one had the same title', () => {
			// Show a page and record what is announced after it.
			const said: (string | null)[] = [];
			cy.openReader();
			cy.showMarkdown('# Getting Started\n', { title: 'Getting Started' });
			cy.get('[role="status"]')
				.should('have.text', 'Getting Started')
				.then(($status) => {
					new MutationObserver(() => said.push($status.text())).observe($status[0], { childList: true });
				});

			// Open another page with the same title, which is announced again.
			cy.contains(byTestId('nav-link'), 'Getting Started').click();
			cy.wrap(said).should('include', 'Getting Started');
		});

		it('announces how many pages a search found', () => {
			// Search while the host is still reading files.
			cy.openReader({ stream: '1' });
			cy.get(byTestId('search-input')).type('scanner{enter}');
			cy.get('[role="status"]').should('contain.text', 'The search index is still being built.');

			// Answer with no results and two pages that were not read.
			cy.hostSends({ type: 'searchResults', query: 'scanner', results: [], unread: 2 });
			cy.get('[role="status"]').should(
				'have.text',
				'No pages match. Try fewer or different words. 2 pages could be searched by title and path only.',
			);

			// Answer with one result.
			const result = { uri: `${ROOT}/README.md`, title: 'README', path: 'README.md', snippet: '', ranges: [] };
			cy.hostSends({ type: 'searchResults', query: 'scanner', results: [result] });
			cy.get('[role="status"]').should('have.text', '1 page matches.');
		});

		it('announces a page that cannot be shown', () => {
			cy.openReader();
			cy.hostSends({ type: 'goto', uri: `${ROOT}/missing.md` });
			cy.get('[role="status"]').should(
				'have.text',
				'This page could not be shown. This page is not part of the wiki.',
			);
		});

		it('announces that media could not be loaded', () => {
			// Show an outside page whose one image is missing.
			cy.openReader({ source: 'repository' });
			cy.showMarkdown('# Media\n\n![Gone](gone.png)\n', { external: true });

			// Ask for the image.
			cy.get(byTestId('load-media')).click();
			cy.get('[role="status"]').should('have.text', 'Some images could not be loaded.');
		});

		it('marks the heading being read in the outline for a screen reader', () => {
			// Use a short window, so each heading can reach the top.
			cy.viewport(1280, 400);
			cy.openReader({ page: 'docs/architecture.md' });

			// Go to each heading, and only its entry is marked.
			['Overview', 'Scanner'].forEach((heading) => {
				cy.contains('.toc-link', heading).click();
				cy.get('.toc-link[aria-current="location"]')
					.should('have.length', 1)
					.and('have.text', heading)
					.and('have.class', 'active');
			});
		});
	});

	describe('zoom and narrow windows', () => {
		[640, 320].forEach((width) => {
			it(`keeps the history buttons and the outline in a ${width}px window, without scrolling sideways`, () => {
				// The outline starts closed above the page.
				cy.viewport(width, 400);
				cy.openReader({ page: 'docs/architecture.md' });
				cy.get(byTestId('history-back')).should('be.visible');
				cy.get(`${byTestId('toc')} details`).should('not.have.attr', 'open');

				// Open it and choose a heading, which closes it.
				cy.get(`${byTestId('toc')} summary`).click();
				cy.contains('.toc-link', 'Code').click();
				cy.get(`${byTestId('toc')} details`).should('not.have.attr', 'open');

				// The heading is shown and has the focus.
				cy.get('#code').should('be.visible').and('have.focus');

				// Nothing is wider than the window.
				cy.get(byTestId('main')).should(([main]) => {
					expect(main.scrollWidth).to.equal(main.clientWidth);
				});
				cy.document().should((doc) => expect(doc.documentElement.scrollWidth).to.be.at.most(width));
			});
		});

		it('places the outline after the page when it is beside it, and before the page when it is above it', () => {
			// A wide window has the outline beside the page.
			cy.openReader({ page: 'docs/architecture.md' });
			cy.get(byTestId('toc')).prev().should('have.attr', 'data-testid', 'main');

			// A narrower one has it closed above the page.
			cy.viewport(900, 800);
			cy.get(byTestId('toc')).next().should('have.attr', 'data-testid', 'main');
			cy.get(`${byTestId('toc')} details`).should('not.have.attr', 'open');

			// A wide one opens it beside the page again.
			cy.viewport(1280, 800);
			cy.get(byTestId('toc')).prev().should('have.attr', 'data-testid', 'main');
			cy.get(`${byTestId('toc')} details`).should('have.attr', 'open');
		});

		it('scrolls to the suggestion the arrow keys select', () => {
			// Select the last suggestion of a list too long for the window.
			cy.viewport(640, 300);
			cy.openReader();
			cy.get(byTestId('search-input')).type('a{upArrow}');

			// It is inside the visible part of the list.
			cy.get('.suggestion[aria-selected="true"]').should(($option) => {
				const list = $option.parent()[0].getBoundingClientRect();
				const option = $option[0].getBoundingClientRect();
				expect(option.top).to.be.at.least(list.top);
				expect(option.bottom).to.be.at.most(list.bottom);
			});
		});

		it('makes every small control at least 24 by 24 pixels', () => {
			// Measure the breadcrumbs and the header.
			cy.viewport(320, 800);
			cy.openReader({ page: 'docs/architecture.md' });
			cy.get(`${byTestId('breadcrumbs')} a`).should(expectTargetSize);
			cy.get(byTestId('nav-toggle')).should(expectTargetSize);
			cy.get(byTestId('history-back')).should(expectTargetSize);

			// Open the outline and measure its links.
			cy.get(`${byTestId('toc')} summary`)
				.should(expectTargetSize)
				.click();
			cy.get('.toc-link').should('have.length', 6).each(expectTargetSize);

			// Open the navigation and measure its entries.
			cy.get(byTestId('nav-toggle')).click();
			cy.get(`${byTestId('nav')} a:visible, ${byTestId('nav')} button:visible`)
				.should('have.length.greaterThan', 4)
				.each(expectTargetSize);

			// Close it, search, and measure the results.
			cy.get(byTestId('nav-toggle')).click();
			cy.get(byTestId('search-input')).type('scanner{enter}');
			cy.get('.result-title').should(expectTargetSize);
		});
	});

	describe('display settings', () => {
		afterEach(() => emulateMedia());

		it('keeps its marks and draws diagrams for the background in forced colours', () => {
			// Turn on forced colours with a dark background.
			emulateMedia({ 'forced-colors': 'active', 'prefers-color-scheme': 'dark' });
			cy.openReader({ page: 'docs/architecture.md' });
			cy.window().should((win) => expect(win.matchMedia('(forced-colors: active)').matches).to.equal(true));

			// The lines of a diagram are light.
			cy.diagram().find('.flowchart-link').should('have.css', 'stroke', 'rgb(211, 211, 211)');

			// The current page and the selected suggestion are still marked.
			cy.get(`${byTestId('nav-link')}[aria-current="page"]`).should(expectVisibleMark('::before'));
			cy.get(byTestId('search-input')).type('a{downArrow}');
			cy.get('.suggestion[aria-selected="true"]').should('have.css', 'outline-style', 'solid');

			// So are a current page at the top of the navigation and a link to another site.
			cy.get(byTestId('brand')).click();
			cy.contains(`${byTestId('nav-link')}[aria-current="page"]`, 'README').should(expectVisibleMark('::before'));
			cy.contains('.page-body a', 'Example site').should(expectVisibleMark('::after'));
		});

		const animated = '# Moving\n\n```mermaid\nflowchart LR\n  A e1@--> B\n  e1@{ animate: true }\n```\n';

		[
			{ source: 'the operating system', features: { 'prefers-reduced-motion': 'reduce' }, className: '' },
			{
				source: 'VS Code',
				features: { 'prefers-reduced-motion': 'no-preference' },
				className: 'vscode-reduce-motion',
			},
		].forEach(({ source, features, className }) => {
			it(`stops every animation when ${source} asks for reduced motion`, () => {
				// Ask for reduced motion, then show a diagram that asks to move.
				emulateMedia(features);
				cy.openReader();
				cy.get('body').invoke('addClass', className);
				cy.showMarkdown(animated);

				// The diagram, the folder arrows, and the highlight of a heading are all still.
				cy.diagram().find('.flowchart-link').should('have.css', 'animation-name', 'none');
				cy.get('.chevron').first().should('have.css', 'transition-property', 'none');
				cy.get(byTestId('page-title'))
					.invoke('addClass', 'target-flash')
					.should('have.css', 'animation-name', 'none');
			});
		});

		it('animates a diagram that asks for it otherwise, until VS Code asks for reduced motion', () => {
			// The diagram and the highlight of a heading move.
			cy.openReader();
			cy.showMarkdown(animated);
			cy.diagram().find('.flowchart-link').should('not.have.css', 'animation-name', 'none');
			cy.get(byTestId('page-title'))
				.invoke('addClass', 'target-flash')
				.should('have.css', 'animation-name', 'target-flash');

			// VS Code asks for reduced motion, and the diagram is drawn again without it.
			cy.get('body').invoke('addClass', 'vscode-reduce-motion');
			cy.get<HTMLIFrameElement>('pre.mermaid iframe').should(($frame) => {
				const link = $frame[0].contentDocument?.querySelector('.flowchart-link');
				expect(link && getComputedStyle(link).animationName).to.equal('none');
			});
		});
	});
});
