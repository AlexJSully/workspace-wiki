/**
 * Replaces the shown page with one holding only the given diagrams.
 *
 * @param diagrams The source of each diagram
 */
function showDiagrams(diagrams: string[]): void {
	cy.showMarkdown(`# Atlas Docs\n\n${diagrams.map((source) => `\`\`\`mermaid\n${source}\n\`\`\``).join('\n\n')}\n`);
}

describe('Rendering', () => {
	it('renders Markdown with its own H1 as the title, tables, and inline code', () => {
		cy.openReader();

		// The first heading becomes the title, once.
		cy.get(byTestId('page')).should('have.attr', 'data-kind', 'markdown');
		cy.get('.page-title').should('have.length', 1).and('have.text', 'Atlas Docs');

		// The table, the inline code, and the headings are rendered below it.
		cy.get(`${byTestId('page-body')} .table-scroll table th`)
			.first()
			.should('have.text', 'Setting');
		cy.get(`${byTestId('page-body')} code`)
			.first()
			.should('have.text', 'npm install');
		cy.get(`${byTestId('page-body')} h2`)
			.first()
			.should('have.id', 'install');
	});

	it('shows the front matter description under the title', () => {
		cy.openReader({ page: 'getting-started.md' });
		cy.get('.page-lede').should('have.text', 'Install and first run');
	});

	it('builds "On this page" from the headings and follows its links', () => {
		// The outline lists every heading, with the smaller ones indented.
		cy.openReader({ page: 'docs/architecture.md' });
		cy.get(byTestId('toc'))
			.should('be.visible')
			.within(() => {
				cy.get('.toc-heading').should('have.text', 'On this page');
				cy.get('.toc-item').should('have.length', 6);
				cy.get('.toc-sub').should('have.length', 2);

				// Follow one of its links.
				cy.contains('.toc-link', 'Code').click();
			});

		// The page scrolls to that heading.
		cy.get(byTestId('main')).invoke('scrollTop').should('be.greaterThan', 0);
		cy.get('#code').should('be.visible');
	});

	it('highlights fenced code by its language', () => {
		cy.openReader({ page: 'docs/architecture.md' });
		cy.get(`${byTestId('page-body')} pre.code-block code.language-ts .hljs-keyword`)
			.first()
			.should('have.text', 'export');
	});

	it('scrolls a long line of indented code on its own, not the page', () => {
		// Show code with a line wider than the page.
		cy.openReader();
		cy.showMarkdown(`# Indented\n\n    ${'long '.repeat(300)}\n`);

		// The block scrolls sideways, and the page does not.
		cy.get(`${byTestId('page-body')} pre`).should(($pre) => {
			expect($pre[0].scrollWidth).to.be.greaterThan($pre[0].clientWidth);
		});
		cy.get(byTestId('main')).should(($main) => {
			expect($main[0].scrollWidth).to.equal($main[0].clientWidth);
		});
	});

	it('draws Mermaid diagrams', () => {
		cy.openReader({ page: 'docs/architecture.md' });

		// The drawing holds the text of its source.
		cy.diagram().find('svg').should('contain.text', 'Scanner').and('be.visible');

		// Keep a picture of it.
		cy.get('#data-flow').scrollIntoView();
		cy.screenshot('architecture-page', { capture: 'viewport' });
	});

	it('loads Mermaid as ASCII text, which takes half the memory of text with other characters', () => {
		// Wait for Mermaid to load.
		cy.openReader({ page: 'docs/architecture.md' });
		cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');

		// Its source is present and holds no other character.
		cy.window().then((win) => {
			const { mermaidSource = '' } = win as unknown as { mermaidSource?: string };
			expect(mermaidSource.length).to.be.greaterThan(1_000_000);
			expect(mermaidSource.search(/[^\0-\x7f]/), 'first character outside ASCII').to.equal(-1);
		});
	});

	it('keeps the CSS a diagram writes inside it, so a page cannot read the paths in its links', () => {
		// Write a rule that would outline the links of the page and load an image if it applied to them.
		const load =
			'outline:7px solid red!important;background:url(https://leak.example/a);mask-image:url(https://leak.example/b)';
		const rule = `:is(body:has(a[data-uri]) *){${load}}`;
		const nested = { axisColor: `red} ${rule} .y{color:red`, startByteColor: `red} ${rule} .y{color:red` };
		const directive = (config: object) => `%%{init: ${JSON.stringify(config)}}%%\n`;

		// Put the rule in each place a diagram accepts text.
		const diagrams = [
			`${directive({ themeCSS: `.label${rule}` })}flowchart LR\n  A --> B`,
			`${directive({ fontFamily: `x;} ${rule} .y{color:red` })}flowchart LR\n  A --> B`,
			`${directive({ themeVariables: { radar: nested } })}radar-beta\n  axis A, B, C\n  curve a{1,2,3}`,
			`${directive({ themeVariables: { packet: nested } })}packet-beta\n  0-15: "a"`,
			`flowchart LR\n  A["hi <style>body:has(a[data-uri]) *{${load}}</style>"] --> B`,
			`stateDiagram-v2\n  state "long" as s1\n  s1 --> s2\n  classDef evil fill:red;; ${rule}\n  class s1 evil`,
		];

		// Watch for the images while the diagrams are drawn.
		cy.intercept('https://leak.example/**', { statusCode: 204 }).as('leak');
		cy.openReader();
		showDiagrams(diagrams);

		cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('have.length', diagrams.length);

		// The rule did not reach the links of the page.
		cy.get('a[data-uri]').first().should('not.have.css', 'outline-width', '7px');
		// Sent after any request the diagrams made, so theirs have arrived once it has.
		cy.window().then((win) => {
			new win.Image().src = 'https://leak.example/last';
		});
		cy.wait('@leak').its('request.url').should('equal', 'https://leak.example/last');
		cy.get('@leak.all').should('have.length', 1);
	});

	it('lets a diagram choose its colours but not how its labels are sanitized', () => {
		// Ask for a colour and for data attributes in labels.
		const config = {
			theme: 'base',
			themeVariables: { primaryColor: '#ff0000' },
			dompurifyConfig: { ALLOW_DATA_ATTR: true },
		};

		// Draw the diagram.
		cy.openReader();
		showDiagrams([
			`%%{init: ${JSON.stringify(config)}}%%\nflowchart LR\n  A["<b class='spoof' data-uri='file:///x'>Spoof</b>"]`,
		]);

		// The colour is used, and the attribute is removed.
		cy.diagram().find('.node rect').should('have.css', 'fill', 'rgb(255, 0, 0)');
		cy.diagram().find('.spoof').should('have.text', 'Spoof').and('not.have.attr', 'data-uri');
	});

	it('sends the clicks, shortcuts, and right-clicks made on a diagram to the Docs Reader', () => {
		// Show a diagram that holds a link.
		cy.openReader();
		showDiagrams(['flowchart LR\n  A[Scanner] --> B\n  click A href "https://example.com/scanner"']);
		cy.document().then((doc) => doc.addEventListener('contextmenu', cy.stub().as('contextmenu')));

		// A click on the link opens it through the host.
		cy.diagram().find('a').click();
		cy.hostReceived('openExternal').should('deep.equal', [
			{ type: 'openExternal', url: 'https://example.com/scanner', integrated: false },
		]);

		// A right-click reaches the page, where VS Code opens its menu.
		cy.diagram().find('svg').rightclick();
		cy.get('@contextmenu').should('have.been.calledOnce');

		// A shortcut works from inside the diagram.
		cy.diagram().find('svg').trigger('keydown', { key: '/' });
		cy.get(byTestId('search-input')).should('have.focus');
	});

	it('returns the focus to the page after a click on a diagram, since VS Code ignores keys pressed in its frame', () => {
		cy.openReader();
		showDiagrams(['flowchart LR\n  A[Scanner] --> B']);

		cy.diagram().find('.node').first().click();
		cy.get(byTestId('main')).should('have.focus');
	});

	it('leaves copying text selected in a diagram to the browser', () => {
		// Watch for the keys that reach the page from a diagram.
		cy.openReader();
		showDiagrams(['flowchart LR\n  A[Scanner] --> B']);
		cy.document().then((doc) => doc.addEventListener('keydown', cy.stub().as('keydown')));

		// Both copy shortcuts stay in the diagram.
		cy.diagram().find('svg').trigger('keydown', { key: 'c', metaKey: true });
		cy.diagram().find('svg').trigger('keydown', { key: 'c', ctrlKey: true });
		cy.get('@keydown').should('not.have.been.called');

		// The same key on its own is passed on.
		cy.diagram().find('svg').trigger('keydown', { key: 'c' });
		cy.get('@keydown').should('have.been.calledOnce');
	});

	it('gives a diagram the tooltips it names', () => {
		cy.openReader();
		showDiagrams(['flowchart LR\n  A[Scanner] --> B\n  click A href "https://example.com" "Finds the files"']);

		cy.diagram().find('g[title] > title').should('have.text', 'Finds the files');
	});

	it('shows the whole legend of a radar chart', () => {
		cy.openReader();
		showDiagrams(['radar-beta\n  axis A, B, C\n  curve a["A curve with quite a long name in the legend"]{1,2,3}']);

		cy.diagram()
			.find('.radarLegendText')
			.should(($text) => {
				const { right } = $text[0].getBoundingClientRect();
				expect(right).to.be.at.most($text[0].ownerDocument.documentElement.clientWidth);
			});
	});

	it('removes image maps, whose links would skip the Docs Reader’s own checks', () => {
		cy.openReader();
		const map = '<map name="m"><area shape="rect" coords="0,0,9,9" href="https://evil.example/"></map>';
		cy.showMarkdown(`# Atlas Docs\n\n<p id="map">Map ${map}</p>\n`);

		cy.get('#map').should('contain.text', 'Map').find('map, area').should('not.exist');
	});

	it('loads relative and root-relative images from the workspace', () => {
		cy.openReader({ page: 'docs/architecture.md' });

		// A relative path is resolved from the folder of the page.
		cy.get('img[alt="Data flow"]')
			.should('have.attr', 'src', 'http://localhost:5179/fixtures/docs/images/diagram.svg')
			.and(($img) => expect(($img[0] as HTMLImageElement).naturalWidth).to.be.greaterThan(0));

		// A path that starts with a slash is resolved from the workspace.
		cy.get('img[alt="Root-relative diagram"]').should(
			'have.attr',
			'src',
			'http://localhost:5179/fixtures/docs/images/diagram.svg',
		);
	});

	it('loads every srcset candidate of a responsive image from the workspace', () => {
		cy.openReader({ page: 'docs/architecture.md' });
		const candidates =
			'http://localhost:5179/fixtures/docs/images/diagram.svg 1x, http://localhost:5179/fixtures/docs/images/diagram.svg 2x';
		cy.get('picture source').should('have.attr', 'srcset', candidates);
		cy.get('img[alt="Responsive diagram"]')
			.should('have.attr', 'srcset', candidates)
			.and(($img) => expect(($img[0] as HTMLImageElement).naturalWidth).to.be.greaterThan(0));
	});

	it('strips script, event handlers, and styles from Markdown', () => {
		cy.openReader({ page: 'docs/architecture.md' });

		// Harmless HTML stays.
		cy.get('#inline-html').should('contain.html', '<strong>HTML</strong>');

		// Scripts, styles, and event handlers are removed.
		cy.get(`${byTestId('page-body')} script`).should('not.exist');
		cy.get(`${byTestId('page-body')} style`).should('not.exist');
		cy.get('img[alt="broken"]').should('not.have.attr', 'onerror');

		// None of them had an effect.
		cy.get('body').should('be.visible');
		cy.window().should((win) => expect(Reflect.get(win, '__xss')).to.equal(undefined));
	});

	it('keeps no data attribute a document writes, so it cannot set what a right-click acts on', () => {
		cy.openReader({ page: 'docs/architecture.md' });
		cy.get('#inline-html').should('not.have.attr', 'data-testid');
		cy.get('#spoofed-context').should('have.text', 'Spoofed context');
		cy.get('#spoofed-context').should('not.have.attr', 'data-vscode-context');
		cy.get('#spoofed-context').should('not.have.attr', 'data-uri');
	});

	it('renders HTML files sanitized', () => {
		cy.openReader({ page: 'docs/api.html' });

		// The file is shown as a page of its own kind.
		cy.get(byTestId('page')).should('have.attr', 'data-kind', 'html').and('be.visible');
		cy.get(byTestId('page-title')).should('have.text', 'API reference');

		// Its event handlers and scripts do not run.
		cy.get('#api-paragraph').click();
		cy.get('#api-paragraph').should('not.have.attr', 'onclick');
		cy.window().should((win) => expect(Reflect.get(win, '__xss')).to.equal(undefined));

		// Its headings fill the outline.
		cy.get(`${byTestId('toc')} .toc-item`).should('have.length', 2);
	});

	it('highlights source files', () => {
		cy.openReader({ page: 'src/doc.go' });
		cy.get(byTestId('page')).should('have.attr', 'data-kind', 'code');
		cy.get('pre.code-file code.language-go .hljs-keyword').first().should('have.text', 'package');
	});

	it('shows images inline', () => {
		cy.openReader({ page: 'src/diagram.svg' });
		cy.get('.image-page img')
			.should('have.attr', 'src', 'http://localhost:5179/fixtures/src/diagram.svg')
			.and('have.attr', 'alt', 'Diagram');
	});

	it('offers to open a PDF in its own editor', () => {
		cy.openReader({ page: 'src/manual.pdf' });

		// A note takes the place of the file, with a button to open it.
		cy.get(byTestId('page')).should('have.attr', 'data-kind', 'binary');
		cy.get(byTestId('binary-note')).should('contain.text', 'can’t be shown here');
		cy.get(byTestId('open-preview')).should('be.visible');

		// The PDF is not drawn.
		cy.get(`${byTestId('page')} canvas`).should('not.exist');
	});

	it('offers to open files it cannot show', () => {
		cy.openReader({ page: 'src/data.xlsx' });
		cy.get(byTestId('binary-note')).should('contain.text', 'can’t be shown here');
		cy.get(byTestId('open-preview')).should('be.visible');
	});

	it('says when a long file was cut short', () => {
		cy.openReader({ page: 'src/notes.txt' });
		cy.get('.page-notice').should('contain.text', 'only its beginning is shown');
	});

	it('re-renders when the host sends a newer copy of the page', () => {
		// Wait for the page as it was first read.
		cy.openReader({ page: 'getting-started.md' });
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');

		// The host sends the page again after a save.
		cy.hostSends({
			type: 'page',
			page: {
				uri: 'file:///workspace-root/getting-started.md',
				title: 'Getting Started',
				path: 'getting-started.md',
				kind: 'markdown',
				content: '# Getting Started\n\nSaved just now.\n',
				resourceBase: 'http://localhost:5179/fixtures',
				rootBase: 'http://localhost:5179/fixtures',
			},
		});
		cy.get(byTestId('page-body')).should('contain.text', 'Saved just now.');
	});

	it('keeps the reading position when the host re-sends the page shown', () => {
		const longPage = (note: string) => ({
			type: 'page' as const,
			page: {
				uri: 'file:///workspace-root/getting-started.md',
				title: 'Getting Started',
				path: 'getting-started.md',
				kind: 'markdown' as const,
				content: `# Getting Started\n\n${'A paragraph of filler text.\n\n'.repeat(120)}${note}\n`,
				resourceBase: 'http://localhost:5179/fixtures',
				rootBase: 'http://localhost:5179/fixtures',
			},
		});

		// Scroll down a long page.
		cy.openReader({ page: 'getting-started.md' });
		cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
		cy.hostSends(longPage('First copy.'));
		cy.get(byTestId('page-body')).should('contain.text', 'First copy.');
		cy.get(byTestId('main')).scrollTo(0, 600);
		cy.get(byTestId('main')).invoke('scrollTop').should('be.closeTo', 600, 2);

		// A save sends the page again, and the place is kept.
		cy.hostSends(longPage('Saved copy.'));
		cy.get(byTestId('page-body')).should('contain.text', 'Saved copy.');
		cy.get(byTestId('main')).invoke('scrollTop').should('be.closeTo', 600, 2);

		// Another page opens at its top.
		cy.hostSends({ type: 'goto', uri: 'file:///workspace-root/docs/architecture.md' });
		cy.get(byTestId('page-title')).should('have.text', 'Architecture');
		cy.get(byTestId('main')).invoke('scrollTop').should('equal', 0);
	});
});
