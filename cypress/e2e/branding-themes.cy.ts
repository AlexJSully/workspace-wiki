describe('Branding and themes', () => {
	it('shows the workspace name and logo in the header', () => {
		cy.openReader();
		cy.get(byTestId('brand-name')).should('have.text', 'Atlas');
		cy.get(byTestId('brand-logo'))
			.should('have.attr', 'src', 'http://localhost:5179/fixtures/logo.svg')
			.and(($img) => expect(($img[0] as HTMLImageElement).naturalWidth).to.be.greaterThan(0));
	});

	it('shows only the name when there is no logo', () => {
		cy.openReader({ logo: '0' });
		cy.get(byTestId('brand-logo')).should('not.exist');
		cy.get(byTestId('brand-name')).should('have.text', 'Atlas');
	});

	it('returns home from the name', () => {
		// Start on a page other than the home page.
		cy.openReader({ page: 'src/doc.go' });
		cy.get(byTestId('page-title')).should('have.text', 'Doc');

		// Press the name in the header.
		cy.get(byTestId('brand')).click();
		cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	});

	const themes = [
		{ theme: 'vscode', vscode: 'light', background: 'rgb(255, 255, 255)' },
		{ theme: 'vscode', vscode: 'dark', background: 'rgb(31, 31, 31)' },
		{ theme: 'paper', vscode: 'dark', background: 'rgb(255, 255, 255)' },
		{ theme: 'slate', vscode: 'light', background: 'rgb(15, 20, 26)' },
		{ theme: 'lagoon', vscode: 'light', background: 'rgb(255, 255, 255)' },
	];

	themes.forEach(({ theme, vscode, background }) => {
		it(`applies the ${theme} theme over a ${vscode} VS Code theme`, () => {
			// The Docs Reader wears the theme.
			cy.openReader({ theme, vscode });
			cy.get('.wiki')
				.should('have.attr', 'data-wiki-theme', theme)
				.and('have.css', 'background-color', background);

			// Keep a picture of it once the page is shown.
			cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
			cy.screenshot(`theme-${theme}-${vscode}`, { capture: 'viewport' });
		});
	});

	it('paints the lagoon header teal', () => {
		cy.openReader({ theme: 'lagoon' });
		cy.get('.wiki-header').should('have.css', 'background-color', 'rgb(47, 125, 115)');
	});

	it('keeps the VS Code colours under a high-contrast theme', () => {
		cy.openReader({ theme: 'slate', vscode: 'hc' });
		cy.get('.wiki')
			.should('have.attr', 'data-wiki-theme', 'vscode')
			.and('have.css', 'background-color', 'rgb(0, 0, 0)');
	});

	it('follows VS Code into another colour theme while the Docs Reader is open, redrawing its diagrams', () => {
		// Note the colour of a diagram in a dark theme, and scroll down the page.
		cy.openReader({ theme: 'slate', page: 'docs/architecture.md' });
		cy.diagram().find('.node rect').invoke('css', 'fill').as('darkFill', { type: 'static' });
		cy.get(byTestId('main')).scrollTo(0, 300);

		// VS Code changes to a light high-contrast theme, whose colours the Docs Reader takes on.
		cy.get('body').invoke('attr', 'class', 'vscode-high-contrast-light vscode-high-contrast');
		cy.get('.wiki')
			.should('have.attr', 'data-wiki-theme', 'vscode')
			.and('have.css', 'background-color', 'rgb(255, 255, 255)');

		// The diagram is drawn again in other colours.
		cy.get('@darkFill').then((darkFill) => {
			cy.get('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).should(($frame) => {
				const node = ($frame[0] as HTMLIFrameElement).contentDocument?.querySelector('.node rect');
				expect(node && getComputedStyle(node).fill)
					.to.be.a('string')
					.and.not.equal(darkFill);
			});
		});

		// The page has not moved.
		cy.get(byTestId('main')).invoke('scrollTop').should('equal', 300);
	});

	it('keeps the focus and what is in view while it redraws a diagram for another colour theme', () => {
		// Show a page with a tall diagram above a link.
		cy.openReader();
		cy.showMarkdown(
			`# Atlas Docs\n\n\`\`\`mermaid\nflowchart TB\n  A --> B --> C --> D --> E --> F\n\`\`\`\n\n[Below](#below)\n\n${'Filler.\n\n'.repeat(60)}`,
		);

		// Focus the link and note where it is in the window.
		cy.get<HTMLIFrameElement>('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).then(([drawn]) => {
			cy.contains('.page-body a', 'Below').scrollIntoView().focus();
			cy.contains('.page-body a', 'Below').then(([link]) => {
				const { top } = link.getBoundingClientRect();

				// Change the colour theme, which replaces the frame of the diagram.
				cy.get('body').invoke('attr', 'class', 'vscode-dark');
				cy.get('pre.mermaid iframe', { timeout: 15000 })
					.should('have.length', 1)
					.and(([frame]) => expect(frame).not.to.equal(drawn));

				// The link has kept the focus and its place.
				cy.contains('.page-body a', 'Below')
					.should('have.focus')
					.and(([shown]) => expect(shown.getBoundingClientRect().top).to.be.closeTo(top, 1));
			});
		});
	});

	it('keeps the focus on a diagram it redraws', () => {
		// Show a diagram that holds a link, which makes it a Tab stop.
		cy.openReader();
		cy.showMarkdown(
			'# Atlas Docs\n\n```mermaid\nflowchart LR\n  A --> B\n  click A href "https://example.com"\n```\n',
		);

		// Focus it and change the colour theme.
		cy.get<HTMLIFrameElement>('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).then(([drawn]) => {
			drawn.focus();
			cy.get('body').invoke('attr', 'class', 'vscode-dark');

			// The frame that replaces it has the focus.
			cy.get('pre.mermaid iframe', { timeout: 15000 })
				.should('have.length', 1)
				.and(([frame]) => {
					expect(frame).not.to.equal(drawn);
					expect(frame.ownerDocument.activeElement).to.equal(frame);
				});
		});
	});

	it('does not read a page’s loaded images again for another colour theme', () => {
		// Load the images of a repository page, and wait for its diagram.
		cy.openReader({ source: 'repository', page: 'docs/architecture.md' });
		cy.get(byTestId('load-media')).click();
		cy.get('img[alt="Data flow"]').should('exist');
		cy.get<HTMLIFrameElement>('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).then(([drawn]) => {
			// Change the colour theme, which draws the diagram again.
			cy.clearPosted();
			cy.get('body').invoke('attr', 'class', 'vscode-dark');
			cy.get('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).should(([frame]) => {
				expect(frame).not.to.equal(drawn);
			});

			// The images stay without being asked for again.
			cy.hostReceived('loadMedia').should('have.length', 0);
			cy.get('img[alt="Data flow"]').should('exist');
		});
	});

	it('loads a custom stylesheet after the theme, so its variables win', () => {
		// Load the stylesheet over a theme.
		cy.openReader({ theme: 'paper', customCss: '1' });
		cy.get('link[data-custom-css]').should('have.attr', 'href', 'http://localhost:5179/fixtures/custom.css');

		// Links have its accent colour.
		cy.get(`${byTestId('page-body')} a`)
			.first()
			.should('have.css', 'color', 'rgb(138, 63, 252)');
	});

	it('replaces custom stylesheets when the settings change', () => {
		// Start with a custom stylesheet.
		cy.openReader({ customCss: '1' });
		cy.get('link[data-custom-css]').should('have.length', 1);

		// The settings change to another theme and no stylesheet.
		cy.hostSends({
			type: 'init',
			reader: { name: 'Atlas', theme: 'slate', customCss: [], searchShortcut: true },
			tree: [],
			complete: true,
		});
		cy.get('link[data-custom-css]').should('not.exist');
		cy.get('.wiki').should('have.attr', 'data-wiki-theme', 'slate');
	});
});
