import { confirmLink } from './linkWarning';

const vscode = require('vscode');

/** The options and buttons of the last warning shown. */
function lastWarning(): { message: string; modal: boolean; detail: string; buttons: string[] } {
	const [message, options, ...buttons] = vscode.window.showWarningMessage.mock.lastCall;
	return { message, ...options, buttons };
}

describe('confirmLink', () => {
	test.each([
		{ choice: 'Open link', expected: true },
		{ choice: undefined, expected: false },
	])('answers $expected when the reader chooses $choice', async ({ choice, expected }) => {
		vscode.window.showWarningMessage.mockResolvedValueOnce(choice);

		expect(await confirmLink('https://example.com/a')).toBe(expected);
	});

	it('warns in a dialog of VS Code that shows the site and the whole address', async () => {
		await confirmLink('https://example.com/a?b=c#d');

		const { message, modal, detail, buttons } = lastWarning();
		expect(message).toBe('This link may be dangerous.');
		expect(modal).toBe(true);
		expect(detail).toContain('Site: example.com\n');
		expect(detail).toContain('https://example.com/a?b=c#d');
		expect(buttons).toEqual(['Open link']);
	});

	it('names what opens an address that has no site', async () => {
		await confirmLink('mailto:someone@example.com');

		expect(lastWarning().detail).toContain('Opens with: mailto\n');
	});

	it('says how much of a long address is not shown', async () => {
		await confirmLink(`https://example.com/${'a'.repeat(980)}`);

		expect(lastWarning().detail).toMatch(/a… \(500 more characters\)$/);
	});
});
