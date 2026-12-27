import * as vscode from 'vscode';

/** The button that opens the link. */
const OPEN = 'Open link';
/** Characters of an address shown at most, so a long one cannot push the buttons out of view. */
const MAX_SHOWN = 500;

/**
 * Warns that a link leads out of a wiki that is not the user's own, and asks whether to open it.
 *
 * The address is shown as it is opened: parsed, which spells a look-alike domain in its encoded form,
 * and percent-encoded, which spells out invisible and direction-changing characters.
 *
 * @param address The address, as `URL.href` or `Uri.toString()` writes it
 * @returns `true` only when the user chose to open it
 */
export async function confirmLink(address: string): Promise<boolean> {
	const { host, protocol } = new URL(address);
	const place = host ? `Site: ${host}` : `Opens with: ${protocol.slice(0, -1)}`;
	const shown =
		address.length > MAX_SHOWN
			? `${address.slice(0, MAX_SHOWN)}… (${address.length - MAX_SHOWN} more characters)`
			: address;
	const choice = await vscode.window.showWarningMessage(
		'This link may be dangerous.',
		{ modal: true, detail: `It leads out of the wiki you are reading.\n\n${place}\n\n${shown}` },
		OPEN,
	);
	return choice === OPEN;
}
