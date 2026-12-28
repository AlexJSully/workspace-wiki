import { pages } from '../../src/site/webview/harness/fixtures';

const ROOT = 'file:///workspace-root';
const README = pages('http://localhost:5179').get(`${ROOT}/README.md`)!;

/** Code in every syntax token colour, with a line and a table wide enough to scroll. */
const EVERY_TOKEN = `# Tokens

\`\`\`ts
/** A comment. */
export class Scanner extends Base<string> { private limit: number = 42; scan(root: string): string[] { return [root, 'found', this.limit.toString()]; } }
\`\`\`

\`\`\`css
.wiki #app { color: #ffffff; margin: 2px; }
\`\`\`

\`\`\`html
<a href="index.html">Home</a>
\`\`\`

\`\`\`diff
- removed
+ added
\`\`\`

| ${Array.from({ length: 12 }, (_, index) => `Column heading ${index}`).join(' | ')} |
| ${Array.from({ length: 12 }, () => '---').join(' | ')} |
| ${Array.from({ length: 12 }, () => 'Cell').join(' | ')} |
`;

/**
 * Shows the home page with other Markdown.
 *
 * @param content The Markdown
 */
function showMarkdown(content: string): void {
	cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	cy.hostSends({ type: 'page', page: { ...README, content } });
}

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

describe('Accessibility', () => {
	const looks = [
		{ theme: 'vscode', vscode: 'light' },
		{ theme: 'vscode', vscode: 'dark' },
		{ theme: 'vscode', vscode: 'hc' },
		{ theme: 'vscode', vscode: 'hcLight' },
		{ theme: 'paper', vscode: 'light' },
		{ theme: 'slate', vscode: 'light' },
		{ theme: 'lagoon', vscode: 'light' },
	];

	describe('axe', () => {
		looks.forEach(({ theme, vscode }) => {
			it(`has no violations on a page in the ${theme} theme over a ${vscode} VS Code theme`, () => {
				cy.openSite({ theme, vscode, page: 'docs/architecture.md' });
				cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');
				cy.a11yCheck();
			});

			it(`has no violations on code, tables, and open suggestions in the ${theme} theme over a ${vscode} VS Code theme`, () => {
				cy.openSite({ theme, vscode });
				showMarkdown(`${EVERY_TOKEN}\n\`\`\`mermaid\nnot a diagram\n\`\`\`\n`);
				cy.get('.mermaid-error', { timeout: 15000 }).should('exist');
				cy.get(byTestId('search-input')).type('a{downArrow}');
				cy.get('.suggestion[aria-selected="true"]').should('be.visible');
				cy.a11yCheck();
			});
		});

		[640, 320].forEach((width) => {
			it(`has no violations in a ${width}px window with the outline and navigation open`, () => {
				cy.viewport(width, 800);
				cy.openSite({ page: 'docs/architecture.md' });
				cy.get(`${byTestId('toc')} summary`).click();
				cy.get('.toc-link').first().should('be.visible');
				cy.get(byTestId('nav-toggle')).click();
				cy.get(byTestId('nav')).should('be.visible');
				cy.a11yCheck();
			});
		});

		it('has no violations on the search results', () => {
			cy.openSite();
			cy.get(byTestId('search-input')).type('scanner{enter}');
			cy.get(byTestId('search-result')).should('exist');
			cy.a11yCheck();
		});

		it('has no violations on the landing page', () => {
			cy.openSite({ fixture: 'noReadme' });
			cy.get(byTestId('landing')).should('exist');
			cy.a11yCheck();
		});
	});

	describe('focus', () => {
		it('moves to the title of the page a link in the page opens', () => {
			cy.openSite();
			cy.contains('.page-body a', 'getting started').focus().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started').and('have.focus');
		});

		it('moves to the title of the page a search result opens', () => {
			cy.openSite();
			cy.get(byTestId('search-input')).type('node.js{enter}');
			cy.get('.result-title').first().focus().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started').and('have.focus');
		});

		it('moves to the title of the home page from the breadcrumbs', () => {
			cy.openSite({ page: 'docs/architecture.md' });
			cy.get(`${byTestId('breadcrumbs')} a`)
				.focus()
				.click();
			cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs').and('have.focus');
		});

		it('stays in the page when a save renders it again', () => {
			cy.openSite();
			cy.contains('.page-body a', 'getting started').focus();
			showMarkdown('# Saved\n');
			cy.get(byTestId('page-title')).should('have.text', 'Saved').and('have.focus');
		});

		it('is not taken from an editor beside the site when a save renders the page again', () => {
			cy.openSite();
			cy.contains('.page-body a', 'getting started').focus();
			cy.document().then((doc) => cy.stub(doc, 'hasFocus').returns(false));
			showMarkdown('# Saved\n');
			cy.get(byTestId('page-title')).should('have.text', 'Saved').and('not.have.focus');
		});

		it('stays on the navigation entry that opens a page', () => {
			cy.openSite();
			cy.contains(byTestId('nav-link'), 'Getting Started').focus().click();
			cy.get(byTestId('page-title')).should('have.text', 'Getting Started');
			cy.contains(byTestId('nav-link'), 'Getting Started').should('have.focus');
		});

		[
			{ from: 'the outline', link: '.toc-link:contains("Install")' },
			{ from: 'the page', link: '.page-body a:contains("Jump to install")' },
		].forEach(({ from, link }) => {
			it(`moves to the heading an anchor link in ${from} names`, () => {
				cy.openSite();
				cy.get(link).focus().click();
				cy.get('#install').should('have.focus');
			});
		});

		it('moves to the heading a link to another page names', () => {
			cy.openSite();
			cy.contains('.page-body a', 'Architecture overview').focus().click();
			cy.get('#overview').should('have.focus');
		});

		it('moves to the page body when loading the media removes the warning', () => {
			cy.openSite({ source: 'repository', page: 'docs/architecture.md' });
			cy.get(byTestId('load-media')).focus().click();
			cy.get(byTestId('page-body')).should('have.focus');
		});

		it('moves to the other history button when the one used turns itself off', () => {
			cy.openSite();
			cy.contains(byTestId('nav-link'), 'Getting Started').click();
			cy.get(byTestId('history-back')).focus().click().should('be.disabled');
			cy.get(byTestId('history-forward')).should('have.focus').click().should('be.disabled');
			cy.get(byTestId('history-back')).should('have.focus');
		});

		[
			{ action: 'Escape closes it', close: () => cy.focused().type('{esc}') },
			{ action: 'a page is chosen', close: () => cy.focused().click() },
		].forEach(({ action, close }) => {
			it(`returns to the toggle of the narrow navigation when ${action}`, () => {
				cy.viewport(600, 800);
				cy.openSite();
				cy.get(byTestId('nav-toggle')).click();
				cy.contains(byTestId('nav-link'), 'Getting Started').focus();
				close();
				cy.get(byTestId('nav')).should('not.be.visible');
				cy.get(byTestId('nav-toggle')).should('have.focus');
			});
		});

		it('skips the navigation with the first Tab stop', () => {
			cy.openSite({ page: 'docs/architecture.md' });
			cy.get(byTestId('page-title')).should('have.text', 'Architecture');
			cy.press(Cypress.Keyboard.Keys.TAB);
			cy.focused().should('have.text', 'Skip to content').and('be.visible').click();
			cy.get(byTestId('page-title')).should('have.focus');
		});

		it('brings the title back into view when skipping to it from further down the page', () => {
			cy.openSite({ page: 'docs/architecture.md' });
			cy.get(byTestId('page-title')).should('have.text', 'Architecture');
			cy.get(byTestId('main')).scrollTo('bottom');
			cy.get('.skip-link').focus().click();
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
			cy.openSite({ theme: 'lagoon' });
			cy.get(byTestId('brand')).focus().should('have.css', 'outline-color', 'rgb(255, 255, 255)');
		});

		it('stops at a diagram only when it holds a link', () => {
			cy.openSite();
			showMarkdown(
				[
					'# Diagrams',
					'```mermaid\nflowchart LR\n  A --> B\n```',
					'```mermaid\nflowchart LR\n  A --> B\n  click A href "https://example.com"\n```',
				].join('\n\n'),
			);
			cy.get('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 }).should('have.length', 2);
			cy.get('pre.mermaid iframe').eq(0).should('have.attr', 'tabindex', '-1');
			cy.get('pre.mermaid iframe').eq(1).should('not.have.attr', 'tabindex');
		});
	});

	describe('names, roles, and announcements', () => {
		it('makes code and tables a named Tab stop only while they scroll', () => {
			cy.openSite();
			showMarkdown(EVERY_TOKEN);
			cy.get('.table-scroll')
				.should('have.attr', 'tabindex', '0')
				.and('have.attr', 'aria-label', 'Scrollable table');
			cy.get('.code-block')
				.first()
				.should('have.attr', 'tabindex', '0')
				.and('have.attr', 'role', 'group')
				.and('have.attr', 'aria-label', 'Scrollable code');
			cy.get('.code-block').eq(1).should('not.have.attr', 'tabindex');

			cy.viewport(4000, 800);
			cy.get('.wiki').invoke('attr', 'style', '--wiki-content-width: 200rem');
			cy.get('.code-block').first().should('not.have.attr', 'tabindex');
			cy.get('.code-block').first().should('not.have.attr', 'role');
		});

		it('keeps the role and name a document gives its own preformatted text', () => {
			const drawing = (id: string, text: string) =>
				`<pre id="${id}" role="img" aria-label="Client and server">${text}</pre>`;
			cy.openSite();
			showMarkdown(`# Drawings\n\n${drawing('fits', 'a')}\n\n${drawing('scrolls', 'a-'.repeat(300))}\n`);
			cy.get('#scrolls').should('have.attr', 'tabindex', '0');
			cy.get('#fits').should('not.have.attr', 'tabindex');
			['#fits', '#scrolls'].forEach((id) => {
				cy.get(id).should('have.attr', 'role', 'img').and('have.attr', 'aria-label', 'Client and server');
			});
		});

		it('announces the page shown and names the document after it', () => {
			cy.openSite();
			cy.contains(byTestId('nav-link'), 'Getting Started').click();
			cy.get('[role="status"]').should('have.length', 1).and('have.text', 'Getting Started');
			cy.title().should('equal', 'Getting Started');
		});

		it('announces how many pages a search found', () => {
			cy.openSite({ stream: '1' });
			cy.get(byTestId('search-input')).type('scanner{enter}');
			cy.get('[role="status"]').should('contain.text', 'The search index is still being built.');
			cy.hostSends({ type: 'searchResults', query: 'scanner', results: [], unread: 2 });
			cy.get('[role="status"]').should(
				'have.text',
				'No pages match. Try fewer or different words. 2 pages could be searched by title and path only.',
			);
		});

		it('announces a page that cannot be shown', () => {
			cy.openSite();
			cy.hostSends({ type: 'goto', uri: `${ROOT}/missing.md` });
			cy.get('[role="status"]').should(
				'have.text',
				'This page could not be shown. This page is not part of the wiki.',
			);
		});

		it('announces that media could not be loaded', () => {
			cy.openSite();
			cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
			cy.hostSends({
				type: 'page',
				page: { ...README, external: true, content: '# Media\n\n![Gone](gone.png)\n' },
			});
			cy.get(byTestId('load-media')).click();
			cy.get('[role="status"]').should('have.text', 'Some images could not be loaded.');
		});

		it('marks the heading being read in the outline for a screen reader', () => {
			cy.openSite({ page: 'docs/architecture.md' });
			cy.get('.toc-link[aria-current="location"]').should('have.length', 1).and('have.class', 'active');
		});
	});

	describe('zoom and narrow windows', () => {
		[640, 320].forEach((width) => {
			it(`keeps the history buttons and the outline in a ${width}px window, without scrolling sideways`, () => {
				cy.viewport(width, 400);
				cy.openSite({ page: 'docs/architecture.md' });
				cy.get(byTestId('history-back')).should('be.visible');
				cy.get(`${byTestId('toc')} details`).should('not.have.attr', 'open');
				cy.get(`${byTestId('toc')} summary`).click();
				cy.contains('.toc-link', 'Code').click();
				cy.get(`${byTestId('toc')} details`).should('not.have.attr', 'open');
				cy.get('#code').should('be.visible').and('have.focus');
				cy.document().should((doc) => expect(doc.documentElement.scrollWidth).to.be.at.most(width));
			});
		});

		it('places the outline after the page when it is beside it, and before the page when it is above it', () => {
			cy.openSite({ page: 'docs/architecture.md' });
			cy.get(byTestId('toc')).prev().should('have.attr', 'data-testid', 'main');
			cy.viewport(900, 800);
			cy.get(byTestId('toc')).next().should('have.attr', 'data-testid', 'main');
			cy.get(`${byTestId('toc')} details`).should('not.have.attr', 'open');
			cy.viewport(1280, 800);
			cy.get(byTestId('toc')).prev().should('have.attr', 'data-testid', 'main');
			cy.get(`${byTestId('toc')} details`).should('have.attr', 'open');
		});

		it('scrolls to the suggestion the arrow keys select', () => {
			cy.viewport(640, 300);
			cy.openSite();
			cy.get(byTestId('search-input')).type('a{upArrow}');
			cy.get('.suggestion[aria-selected="true"]').should(($option) => {
				const list = $option.parent()[0].getBoundingClientRect();
				const option = $option[0].getBoundingClientRect();
				expect(option.top).to.be.at.least(list.top);
				expect(option.bottom).to.be.at.most(list.bottom);
			});
		});

		it('makes every small control at least 24 by 24 pixels', () => {
			cy.viewport(320, 800);
			cy.openSite({ page: 'docs/architecture.md' });
			cy.get(`${byTestId('breadcrumbs')} a`).should(expectTargetSize);
			cy.get(byTestId('nav-toggle')).should(expectTargetSize);
			cy.get(byTestId('history-back')).should(expectTargetSize);
			cy.get(`${byTestId('toc')} summary`).should(expectTargetSize);
			cy.get(byTestId('search-input')).type('scanner{enter}');
			cy.get('.result-title').should(expectTargetSize);
		});
	});

	describe('display settings', () => {
		afterEach(() => emulateMedia());

		it('keeps its marks and draws diagrams for the background in forced colours', () => {
			emulateMedia({ 'forced-colors': 'active', 'prefers-color-scheme': 'dark' });
			cy.openSite({ page: 'docs/architecture.md' });
			cy.window().should((win) => expect(win.matchMedia('(forced-colors: active)').matches).to.equal(true));

			cy.diagram().find('.flowchart-link').should('have.css', 'stroke', 'rgb(211, 211, 211)');
			cy.get(`${byTestId('nav-link')}[aria-current="page"]`).should(($link) => {
				const bar = getComputedStyle($link[0], '::before');
				const page = getComputedStyle($link[0].ownerDocument.querySelector('.wiki')!);
				expect(bar.display).to.equal('block');
				expect(bar.backgroundColor).not.to.equal(page.backgroundColor);
			});
			cy.get(byTestId('search-input')).type('a{downArrow}');
			cy.get('.suggestion[aria-selected="true"]').should('have.css', 'outline-style', 'solid');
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
				emulateMedia(features);
				cy.openSite();
				cy.get('body').invoke('addClass', className);
				showMarkdown(animated);
				cy.diagram().find('.flowchart-link').should('have.css', 'animation-name', 'none');
				cy.get('.chevron').first().should('have.css', 'transition-property', 'none');
			});
		});

		it('animates a diagram that asks for it otherwise', () => {
			cy.openSite();
			showMarkdown(animated);
			cy.diagram().find('.flowchart-link').should('not.have.css', 'animation-name', 'none');
		});
	});
});
