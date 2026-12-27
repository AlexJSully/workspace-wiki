import { readSettings } from '@scanner';
import { matchesGlobPattern } from '@utils';
import * as vscode from 'vscode';

/**
 * Reads which folders a scan could show documents from, so a source need not list the others.
 *
 * @returns Whether a folder, by its path from the source's root, is neither excluded, hidden, nor
 * deeper than the settings allow
 */
export function folderFilter(): (path: string) => boolean {
	const { excludeGlobs, maxSearchDepth, showHiddenFiles, showIgnoredFiles } = readSettings(vscode.workspace);
	return (path) => {
		const segments = path.split('/');
		return (
			// The trailing slash lets `**/name/**` match the folder itself.
			(showIgnoredFiles || !matchesGlobPattern(`/${path}/`, excludeGlobs)) &&
			(showHiddenFiles || !segments.some((segment) => segment.startsWith('.'))) &&
			// A file in the folder is one level deeper than the folder.
			(maxSearchDepth === 0 || segments.length < maxSearchDepth)
		);
	};
}
