/// <reference types="cypress" />
import type { HostToView, PageData, ViewToHost } from '@docsReader/protocol';
import 'cypress-axe';
import { pages } from '../../src/docsReader/webview/harness/fixtures';

declare global {
	// eslint-disable-next-line no-unused-vars
	namespace Cypress {
		interface Chainable {
			/**
			 * Opens the harness with query parameters (`fixture`, `theme`, `vscode`, `customCss`, `logo`, `shortcut`, `page`, `source`, `stream`).
			 *
			 * @param _params Query parameters
			 * @returns The chain
			 */
			openReader(_params?: Record<string, string>): Chainable<void>;
			/**
			 * Delivers a message to the webview as the extension host would.
			 *
			 * @param _message The host message
			 * @returns The chain
			 */
			hostSends(_message: HostToView): Chainable<void>;
			/**
			 * Shows the home page with other Markdown, once the page itself has arrived.
			 *
			 * @param _content The Markdown
			 * @param _extra Other properties of the page to replace
			 * @returns The chain
			 */
			showMarkdown(_content: string, _extra?: Partial<PageData>): Chainable<void>;
			/**
			 * Reads the webview's posts of one type; the read retries with the assertions chained after it.
			 *
			 * @param _type The message type
			 * @returns The matching messages, oldest first
			 */
			hostReceived<T extends ViewToHost['type']>(_type: T): Chainable<Extract<ViewToHost, { type: T }>[]>;
			/**
			 * Forgets the messages posted so far.
			 *
			 * @returns The chain
			 */
			clearPosted(): Chainable<void>;
			/**
			 * Waits for one of the page's diagrams and enters the frame it is drawn in.
			 *
			 * @param _index Its place on the page, from 0, the default
			 * @returns The frame's body
			 */
			diagram(_index?: number): Chainable<JQuery<HTMLElement>>;
			/**
			 * Injects axe and checks the page, logging each violation to the terminal.
			 *
			 * @returns The chain
			 */
			a11yCheck(): Chainable<void>;
		}
	}

	/** Builds a `[data-testid="…"]` selector. */
	// eslint-disable-next-line no-unused-vars
	var byTestId: (_id: string) => string;
}

globalThis.byTestId = (id: string): string => `[data-testid="${id}"]`;

Cypress.Commands.add('openReader', (params: Record<string, string> = {}) => {
	const query = new URLSearchParams(params).toString();
	cy.visit(query ? `/?${query}` : '/');
	cy.get('.wiki[data-state="ready"]');
});

Cypress.Commands.add('hostSends', (message: HostToView) => {
	cy.window().its('__harness').invoke('deliver', message);
});

Cypress.Commands.add('showMarkdown', (content: string, extra: Partial<PageData> = {}) => {
	const readme = pages('http://localhost:5179').get('file:///workspace-root/README.md')!;
	cy.get(byTestId('page-title')).should('have.text', 'Atlas Docs');
	cy.hostSends({ type: 'page', page: { ...readme, content, ...extra } });
});

Cypress.Commands.add('hostReceived', (type: ViewToHost['type']) =>
	cy
		.window()
		.its('__harness')
		.invoke('getPosted')
		.invoke('filter', (message: ViewToHost) => message.type === type),
);

Cypress.Commands.add('clearPosted', () => {
	cy.window().its('__harness').invoke('clearPosted');
});

Cypress.Commands.add('diagram', (index = 0) =>
	cy
		.get<HTMLIFrameElement>('pre.mermaid.mermaid-rendered iframe', { timeout: 15000 })
		.eq(index)
		.its('0.contentDocument.body')
		.then((body: HTMLElement) => cy.wrap(Cypress.$(body))),
);

/**
 * Logs each accessibility violation in the terminal so a failure names the offending rule and elements.
 *
 * @param violations Violations reported by axe; `any` because `cypress-axe` does not export the type
 */
function logViolations(violations: any): void {
	const lines = violations.map(
		(violation: any) =>
			`${violation.id} (${violation.impact}): ${violation.help}\n${violation.nodes
				.map((node: any) => `  ${node.target.join(' ')} ${node.failureSummary ?? ''}`)
				.join('\n')}`,
	);
	cy.task('log', `Accessibility violations:\n${lines.join('\n')}`);
}

// `cy.injectAxe()` evaluates axe's source, which the harness's Content Security Policy forbids, as the
// real webview's does. Loading the copy the harness build serves as a script keeps that policy on.
Cypress.Commands.add('a11yCheck', () => {
	cy.document().then((doc) => {
		if (!doc.querySelector('script[data-axe]')) {
			const script = doc.createElement('script');
			script.src = '/axe.min.js';
			script.dataset.axe = '';
			doc.head.appendChild(script);
		}
	});
	cy.window().its('axe').should('exist');
	cy.get('pre.mermaid:not(.mermaid-rendered, .mermaid-failed)', { timeout: 15000 }).should('not.exist');
	cy.checkA11y(undefined, { iframes: false }, logViolations);

	// axe cannot run in a diagram's frame, which allows no script, so a copy of each drawing is checked in the page.
	cy.document().then((doc) => {
		const frames = [...doc.querySelectorAll<HTMLIFrameElement>('pre.mermaid iframe')];
		if (frames.length === 0) {
			return;
		}
		const copies = doc.createElement('div');
		copies.id = 'DiagramCopies';
		copies.append(...frames.map((frame) => doc.importNode(frame.contentDocument!.querySelector('svg')!, true)));
		doc.querySelector('.page-body')!.append(copies);
		cy.checkA11y('#DiagramCopies', undefined, logViolations);
	});
});

export {};
