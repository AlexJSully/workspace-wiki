/**
 * Configuration and settings utilities for workspace wiki
 */
import * as vscode from 'vscode';

/**
 * Gets workspace wiki configuration
 *
 * @returns The `workspaceWiki` workspace configuration
 */
export function getWorkspaceWikiConfig(): vscode.WorkspaceConfiguration {
	return vscode.workspace.getConfiguration('workspaceWiki');
}

/**
 * Gets supported file extensions from configuration
 *
 * @returns The configured extensions, or `['md', 'markdown', 'mdx', 'txt']` by default
 */
export function getSupportedExtensions(): string[] {
	const config = getWorkspaceWikiConfig();
	return config.get<string[]>('supportedExtensions') || ['md', 'markdown', 'mdx', 'txt'];
}

/**
 * Gets the include patterns that add files beyond `supportedExtensions`.
 *
 * Entries are type-checked rather than coalesced: the setting is user JSON, where a bare string in
 * place of an array would otherwise reach a caller that iterates it.
 *
 * @param config The configuration to read; pass the one already in hand so a caller reading several
 * settings sees one consistent snapshot rather than re-resolving between reads
 * @returns The configured `includeGlobs`, or an empty list when unset or malformed
 */
export function getIncludeGlobs(config: vscode.WorkspaceConfiguration = getWorkspaceWikiConfig()): string[] {
	const value = config.get<unknown>('includeGlobs');

	return Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? (value as string[]) : [];
}

/**
 * Reports whether the Docs Reader may open repositories and folders other than the workspace.
 *
 * @returns The `docsReader.openOtherSources` setting, on by default; anything but `true` counts as off
 */
export function canOpenOtherSources(): boolean {
	return getWorkspaceWikiConfig().get<unknown>('docsReader.openOtherSources', true) === true;
}

/**
 * Reads the `openWith` entries in the user's own settings, not a workspace's or this extension's
 * defaults.
 *
 * A default is not a request. Widening `supportedExtensions` from the merged value would let a new
 * key shipped in `package.json` rewrite the settings file of every user whose list predates it.
 *
 * @param config The `workspaceWiki` configuration
 * @returns The user's own `openWith` entries
 */
function getUserSetOpenWith(config: vscode.WorkspaceConfiguration): Record<string, string> {
	return config.inspect<Record<string, string>>('openWith')?.globalValue ?? {};
}

/**
 * Syncs openWith extensions to supportedExtensions
 *
 * Adds any extension the user set in `openWith` but left out of `supportedExtensions`, then writes
 * the result back to the workspace configuration when a change is needed (side effect; returns nothing).
 */
export function syncOpenWithToSupportedExtensions(): void {
	const config = getWorkspaceWikiConfig();
	const openWith = getUserSetOpenWith(config);
	let supportedExtensions = getSupportedExtensions();

	// Ensure supportedExtensions is a valid array
	if (!Array.isArray(supportedExtensions)) {
		supportedExtensions = ['md', 'markdown', 'mdx', 'txt'];
	}

	const openWithKeys = Object.keys(openWith);
	let updated = false;

	for (const ext of openWithKeys) {
		if (!supportedExtensions.includes(ext)) {
			supportedExtensions.push(ext);
			updated = true;
		}
	}

	// Also check if we needed to reset the array
	const originalExtensions = config.get<string[]>('supportedExtensions');
	if (!Array.isArray(originalExtensions)) {
		updated = true;
	}

	if (updated) {
		// A workspace this extension is allowed to read is not always one it is allowed to write:
		// an untrusted or virtual workspace rejects here, and an unhandled rejection would surface
		// to the user as an extension error over a setting they never asked to change.
		Promise.resolve(
			config.update('supportedExtensions', supportedExtensions, vscode.ConfigurationTarget.Workspace),
		).catch((error) => {
			console.error('[WorkspaceWiki] Failed to sync supportedExtensions:', error);
		});
	}
}
