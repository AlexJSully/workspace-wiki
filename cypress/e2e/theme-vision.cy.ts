import axe from 'axe-core';
import { type ColourBlindness, type Rgb, simulateColourBlindness } from '../../src/test/colourVision';
import { EVERY_TOKEN } from '../support/samples';

/** A colour as axe holds it, with channels from 0 to 255. */
interface AxeColour {
	red: number;
	green: number;
	blue: number;
	alpha: number;
	parseString(_css: string): void;
}

/** The colour functions of axe, which its own types leave out. */
const { Color, flattenColors, getContrast } = (
	axe.commons as unknown as {
		color: {
			Color: new (_red: number, _green: number, _blue: number, _alpha?: number) => AxeColour;
			flattenColors(_source: AxeColour, _backdrop: AxeColour): AxeColour;
			getContrast(_backdrop: AxeColour, _source: AxeColour): number;
		};
	}
).color;

/** The contrast WCAG 2.2 AA asks of text (1.4.3) and of everything else a reader needs to see (1.4.11). */
const TEXT = 4.5;
const MARK = 3;

/** Each default look, and whether its colours come from this project and not from VS Code. */
const LOOKS = [
	{ theme: 'vscode', vscode: 'light2026', own: false },
	{ theme: 'vscode', vscode: 'dark2026', own: false },
	{ theme: 'vscode', vscode: 'light', own: false },
	{ theme: 'vscode', vscode: 'dark', own: false },
	{ theme: 'vscode', vscode: 'hc', own: false },
	{ theme: 'vscode', vscode: 'hcLight', own: false },
	{ theme: 'paper', vscode: 'light', own: true },
	{ theme: 'slate', vscode: 'light', own: true },
	{ theme: 'lagoon', vscode: 'light', own: true },
];

const COLOUR_BLINDNESS: ColourBlindness[] = ['protanopia', 'deuteranopia', 'tritanopia', 'achromatopsia'];

/** Markdown with a link on each background a page has, and code in every token colour. */
const MARKDOWN = `${EVERY_TOKEN}
A [link](https://example.com) and a [\`link in code\`](https://example.com).

| [Link in a heading](https://example.com) |
| --- |
| [Link in a cell](https://example.com) |
`;

/** One thing drawn on the page, with the contrast it needs. */
interface Drawn {
	name: string;
	colour: AxeColour;
	backdrop: AxeColour;
	least: number;
}

/** Where a colour is read: a property of an element, or of one of its pseudo-elements. */
interface Mark {
	selector: string;
	property: 'backgroundColor' | 'borderLeftColor' | 'borderRightColor' | 'borderTopColor' | 'color' | 'stroke';
	pseudo?: string;
	/** Whether the mark is drawn on its element's own background, and not on what is around the element. */
	inside?: boolean;
	least?: number;
}

const CURRENT_PAGE: Mark = {
	selector: '.nav-link[aria-current="page"]',
	pseudo: '::before',
	property: 'backgroundColor',
};
const CURRENT_HEADING: Mark = { selector: '.toc-link.active', property: 'borderLeftColor' };
const EXTERNAL_ARROW: Mark = {
	selector: '.page-body a[data-link-kind="external"]',
	pseudo: '::after',
	property: 'backgroundColor',
	inside: true,
};
const FOLDER_ARROW: Mark = { selector: '.chevron', property: 'borderRightColor' };
const HEADER_ICON: Mark = { selector: '.icon-button:not(:disabled) svg', property: 'stroke' };
const SEARCH_EDGE: Mark = { selector: '.search-input', property: 'borderTopColor' };
const SEARCH_TEXT: Mark = { selector: '.search-input', property: 'color', inside: true, least: TEXT };
const SEARCH_HINT: Mark = { ...SEARCH_TEXT, pseudo: '::placeholder' };

function parse(css: string): AxeColour {
	const colour = new Color(0, 0, 0);
	colour.parseString(css);

	return colour;
}

/** Returns the solid colour behind an element's contents, out through the frame that holds it. */
function backdropOf(element: Element | null): AxeColour {
	if (!element) {
		return new Color(255, 255, 255);
	}
	const { backgroundColor, backgroundImage } = getComputedStyle(element);
	// The gradient behind a page's path is strongest at its first colour.
	const gradientStart = /^linear-gradient\(90deg, ([^)]+\))/.exec(backgroundImage)?.[1];
	const parent = element.parentElement ?? element.ownerDocument.defaultView?.frameElement ?? null;

	return flattenColors(parse(gradientStart ?? backgroundColor), backdropOf(parent));
}

function describeElement(element: Element): string {
	const text = element.textContent?.trim().slice(0, 30);

	return `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''} "${text}"`;
}

function isShown(element: Element): boolean {
	return element.checkVisibility({ visibilityProperty: true }) && !element.closest(':disabled');
}

/** Reads every element that holds text of its own. */
function textIn(root: ParentNode): Drawn[] {
	return [...root.querySelectorAll('*')]
		.filter((element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()))
		.filter(isShown)
		.map((element) => ({
			name: `text of ${describeElement(element)}`,
			colour: parse(getComputedStyle(element).color),
			backdrop: backdropOf(element),
			least: TEXT,
		}));
}

/** Reads a mark on each element that shows it, and fails when none does. */
function markIn(root: ParentNode, { selector, property, pseudo, inside, least = MARK }: Mark): Drawn[] {
	const drawn = [...root.querySelectorAll(selector)]
		.filter((element) => isShown(element) && getComputedStyle(element, pseudo).display !== 'none')
		.map((element) => {
			const style = getComputedStyle(element, pseudo);
			const colour = parse(style[property]);
			colour.alpha *= Number(style.opacity);

			return {
				name: `${property} of ${describeElement(element)}${pseudo ?? ''}`,
				colour,
				backdrop: backdropOf(inside ? element : element.parentElement),
				least,
			};
		});
	expect(drawn, `${selector}${pseudo ?? ''} on the page`).not.to.have.length(0);

	return drawn;
}

/** Focuses each Tab stop in turn and reads its ring. */
function focusRingsIn(root: ParentNode): Drawn[] {
	const stops = [
		...root.querySelectorAll<HTMLElement>('a[href], button, input, summary, [tabindex="0"]:not(iframe)'),
	].filter(isShown);
	expect(stops, 'Tab stops').not.to.have.length(0);

	return stops.map((stop) => {
		stop.focus();
		const { outlineColor, outlineOffset, outlineStyle } = getComputedStyle(stop);
		const name = `focus ring of ${describeElement(stop)}`;
		expect(outlineStyle, name).to.equal('solid');

		return {
			name,
			colour: parse(outlineColor),
			backdrop: backdropOf(parseFloat(outlineOffset) < 0 ? stop : stop.parentElement),
			least: MARK,
		};
	});
}

/** Returns a colour as a reader sees it, once it is flattened onto what is behind it. */
function seenBy(kind: ColourBlindness, { red, green, blue }: AxeColour): AxeColour {
	return new Color(...(simulateColourBlindness([red, green, blue] as Rgb, kind).map(Math.round) as Rgb));
}

/**
 * Checks that everything drawn reaches its contrast, listing all that does not.
 *
 * @param drawn What is drawn
 * @param own Whether to check it with each kind of colour blindness simulated too
 */
function expectContrast(drawn: Drawn[], own: boolean): void {
	const faint = drawn.flatMap(({ name, colour, backdrop, least }) => {
		const solid = flattenColors(colour, backdrop);
		const ratios = [
			{ vision: 'full colour vision', ratio: getContrast(backdrop, solid) },
			...(own ? COLOUR_BLINDNESS : []).map((kind) => ({
				vision: kind,
				ratio: getContrast(seenBy(kind, backdrop), seenBy(kind, solid)),
			})),
		];

		return ratios
			.filter(({ ratio }) => ratio < least)
			.map(({ vision, ratio }) => `${name}: ${ratio.toFixed(2)} of ${least} with ${vision}`);
	});
	expect([...new Set(faint)].join('\n'), 'too little contrast').to.equal('');
}

/** Moves the mouse over an element, which no script in the page can do. */
function hover(selector: string): Cypress.Chainable<JQuery<HTMLElement>> {
	cy.get(selector)
		.first()
		.scrollIntoView()
		.then(($element) => {
			const [box] = $element[0].getClientRects();
			const frame = window.parent.document.querySelector('.aut-iframe')!.getBoundingClientRect();
			// Cypress shrinks the page to fit its window.
			const scale = frame.width / $element[0].ownerDocument.defaultView!.innerWidth;

			return Cypress.automation('remote:debugger:protocol', {
				command: 'Input.dispatchMouseEvent',
				params: {
					type: 'mouseMoved',
					x: frame.left + (box.left + box.width / 2) * scale,
					y: frame.top + (box.top + box.height / 2) * scale,
				},
			});
		});

	return cy.get(selector).first().should('match', ':hover');
}

function openSuggestions(): void {
	cy.get(byTestId('search-input')).type('a{downArrow}');
	cy.get('.suggestion[aria-selected="true"]').should('be.visible');
}

function openResults(): void {
	cy.get(byTestId('search-input')).type('scanner{enter}');
	cy.get('.result-snippet mark').should('be.visible');
}

describe('Default themes', () => {
	LOOKS.forEach(({ own, ...look }) => {
		describe(`contrast in the ${look.theme} theme over a ${look.vscode} VS Code theme`, () => {
			it('reaches AA on a page, its navigation, its outline, and its header', () => {
				// Wait for the outline to mark a heading and for the diagram, so everything is drawn.
				cy.openReader({ ...look, page: 'docs/architecture.md' });
				cy.get('.toc-link.active').should('be.visible');
				cy.get('pre.mermaid.mermaid-rendered', { timeout: 15000 }).should('exist');

				// Read all text and each mark that has none.
				cy.get('.wiki').should(([wiki]) => {
					const marks = [CURRENT_PAGE, CURRENT_HEADING, FOLDER_ARROW, SEARCH_EDGE, SEARCH_TEXT, SEARCH_HINT];
					expectContrast([...textIn(wiki), ...marks.flatMap((mark) => markIn(wiki, mark))], own);
				});

				// Move the focus through every Tab stop and read its ring.
				cy.get('.wiki').then(([wiki]) => expectContrast(focusRingsIn(wiki), own));
			});

			it('reaches AA on links, code, and tables', () => {
				cy.openReader(look);
				cy.showMarkdown(MARKDOWN);
				cy.contains('.page-body a', 'Link in a cell').should('exist');

				cy.get('.page-body').then(([body]) => {
					expectContrast([...textIn(body), ...markIn(body, EXTERNAL_ARROW), ...focusRingsIn(body)], own);
				});
			});

			it('reaches AA in a diagram', () => {
				cy.openReader({ ...look, page: 'docs/architecture.md' });

				cy.diagram().then(([body]) => {
					const label = body.querySelector('.nodeLabel')!;
					const node = getComputedStyle(body.querySelector('.node .label-container')!).fill;
					const text = { name: 'node label', colour: parse(getComputedStyle(label).color), least: TEXT };
					const lines = markIn(body, { selector: '.flowchart-link', property: 'stroke' });
					expectContrast([{ ...text, backdrop: parse(node) }, ...lines], own);
				});
			});

			it('reaches AA on suggestions and search results', () => {
				// Select a suggestion, then read the list and the ring around it.
				cy.openReader(look);

				openSuggestions();
				cy.get('.suggestions').then(([list]) => {
					const [selected] = list.querySelectorAll('[aria-selected="true"]');
					const ring = {
						name: 'ring of the selected suggestion',
						colour: parse(getComputedStyle(selected).outlineColor),
						backdrop: backdropOf(selected),
						least: MARK,
					};
					expectContrast([...textIn(list), ring], own);
				});

				// Search instead, then read the results and the header, where the back button is on.
				cy.get(byTestId('search-input')).clear();
				openResults();
				cy.get('.wiki').then(([wiki]) => {
					expectContrast([...textIn(wiki), ...markIn(wiki, HEADER_ICON), ...focusRingsIn(wiki)], own);
				});
			});

			it('reaches AA under the mouse', () => {
				// Move the mouse over each thing that changes colour under it.
				cy.openReader({ ...look, page: 'docs/architecture.md' });
				[
					'.nav-link:not([aria-current="page"])',
					'.nav-folder',
					'.page-body a[href]',
					'.page-actions .button',
					'.toc-link:not(.active)',
					'.brand',
				].forEach((selector) => {
					hover(selector).then(([element]) => expectContrast(textIn(element.parentElement!), own));
				});
				hover('.nav-folder').then(([folder]) => expectContrast(markIn(folder, { ...FOLDER_ARROW }), own));

				// Do the same in the list of suggestions.
				openSuggestions();
				['.suggestion:not([aria-selected="true"])', '.suggestion-all'].forEach((selector) => {
					hover(selector).then(([element]) => expectContrast(textIn(element.parentElement!), own));
				});
			});
		});
	});

	describe('meaning that does not rely on colour', () => {
		it('draws a bar beside the current page at each depth of the navigation', () => {
			['README.md', 'docs/architecture.md'].forEach((page) => {
				cy.openReader({ page });
				cy.get('.wiki').should(([wiki]) => expect(markIn(wiki, CURRENT_PAGE)).to.have.length(1));
			});
		});

		it('sets the heading being read in bold in the outline', () => {
			cy.openReader({ page: 'docs/architecture.md' });
			cy.get('.toc-link.active').should('have.css', 'font-weight', '600');
			cy.get('.toc-link:not(.active)').should('have.css', 'font-weight', '400');
		});

		it('outlines the selected suggestion alone', () => {
			cy.openReader();
			openSuggestions();
			cy.get('.suggestion[aria-selected="true"]').should('have.css', 'outline-style', 'solid');
			cy.get('.suggestion:not([aria-selected="true"])').should('have.css', 'outline-style', 'none');
		});

		it('underlines each match in a search result', () => {
			cy.openReader();
			openResults();
			cy.get('.result-snippet mark').should('have.css', 'text-decoration-line', 'underline');
		});

		it('underlines links in text', () => {
			cy.openReader();
			cy.get('.page-body a[href]').should('have.css', 'text-decoration-line', 'underline');
		});

		it('keeps the sign of each added and removed line in a diff', () => {
			cy.openReader();
			cy.showMarkdown(EVERY_TOKEN);
			cy.get('.hljs-deletion').should('have.text', '- removed');
			cy.get('.hljs-addition').should('have.text', '+ added');
		});
	});
});
