/**
 * File and path manipulation utilities for workspace wiki
 */
import * as vscode from 'vscode';

/**
 * Gets the relative path from workspace root
 *
 * @param uri The file URI
 * @returns The path relative to its workspace folder, or the URI's own path when outside any workspace
 */
export function getRelativePath(uri: vscode.Uri): string {
	const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri);
	if (workspaceFolder) {
		return vscode.workspace.asRelativePath(uri, false);
	}
	return uri.path;
}

/**
 * Checks if a path represents a hidden file or directory
 *
 * @param path The file path to inspect
 * @returns `true` if any segment starts with a dot, is longer than one character, and does not end with a dot
 */
export function isHiddenPath(path: string): boolean {
	if (!path || typeof path !== 'string') {
		return false;
	}

	const pathParts = path.split(/[/\\]/);

	// Check if any part of the path (directory or file) starts with a dot
	// but exclude single dots and files ending with dots
	return pathParts.some((part) => part.startsWith('.') && part.length > 1 && !part.endsWith('.'));
}

/**
 * Normalizes path separators to forward slashes
 *
 * @param path The path to normalize
 * @returns The path with backslashes converted to forward slashes, or `''` for invalid input
 */
export function normalizePath(path: string): string {
	if (!path || typeof path !== 'string') {
		return '';
	}

	return path.replace(/\\/g, '/');
}

/**
 * Gets the directory name from a file path
 *
 * @param path The file path
 * @returns The parent directory name (the second-to-last segment), or `''` if there is none
 */
export function getDirectoryName(path: string): string {
	if (!path || typeof path !== 'string') {
		return '';
	}

	const normalized = normalizePath(path);
	const parts = normalized.split('/');
	return parts[parts.length - 2] || '';
}

/**
 * Gets the file name from a file path
 *
 * @param path The file path
 * @returns The final path segment, or `''` if there is none
 */
export function getFileName(path: string): string {
	if (!path || typeof path !== 'string') {
		return '';
	}

	const normalized = normalizePath(path);
	const parts = normalized.split('/');
	return parts[parts.length - 1] || '';
}

/** Alternatives a list of patterns may spell out; each group multiplies them, so a short one can name millions. */
const MAX_ALTERNATIVES = 1000;

/** Characters read while expanding a list of patterns, which also bounds the length of all alternatives together. */
const MAX_EXPANSION_CHARACTERS = 50_000;

/** What the patterns of a list not yet expanded may still use of the limits. */
interface ExpansionBudget {
	alternatives: number;
	characters: number;
}

/**
 * Starts the limits of a list.
 *
 * @returns The limits, with nothing used
 */
function fullBudget(): ExpansionBudget {
	return { alternatives: MAX_ALTERNATIVES, characters: MAX_EXPANSION_CHARACTERS };
}

/**
 * Splits a glob at its first `{a,b}` alternation.
 *
 * @param pattern The glob
 * @returns The pattern once per alternative, or undefined when it has no alternation or never closes it
 */
export function splitFirstBrace(pattern: string): string[] | undefined {
	const open = pattern.indexOf('{');
	if (open === -1) {
		return undefined;
	}

	// Find the matching close brace and the top-level commas between them.
	let depth = 0;
	const commas: number[] = [];
	let close = -1;
	for (let i = open; i < pattern.length; i++) {
		const char = pattern[i];
		if (char === '{') {
			depth++;
		} else if (char === '}') {
			depth--;
			if (depth === 0) {
				close = i;
				break;
			}
		} else if (char === ',' && depth === 1) {
			commas.push(i);
		}
	}
	if (close === -1) {
		return undefined;
	}

	const head = pattern.slice(0, open);
	const tail = pattern.slice(close + 1);
	const bounds = [open, ...commas, close];
	return bounds.slice(0, -1).map((start, index) => `${head}${pattern.slice(start + 1, bounds[index + 1])}${tail}`);
}

/**
 * Warns that a glob is too large to expand, so its braces match only themselves.
 *
 * @param pattern The glob
 * @returns The glob alone
 */
function leaveAsWritten(pattern: string): string[] {
	console.warn(
		`[WorkspaceWiki] A glob pattern has too many {a,b} alternatives and is read without them: ${pattern.slice(0, 100)}`,
	);
	return [pattern];
}

/**
 * Expands the `{a,b}` alternations of a glob into one pattern per alternative, as VS Code's own glob
 * matcher reads them. Nested groups expand fully; a brace with no closing partner is left as written.
 *
 * @param pattern The glob
 * @param budget What it may use, reduced by what it does; a pattern that needs more uses none of it
 * @returns Every pattern the alternations spell out, or the pattern alone when it has none or needs
 * more than the budget
 */
export function expandBraces(pattern: string, budget = fullBudget()): string[] {
	if (!pattern.includes('{')) {
		return [pattern];
	}

	const expanded: string[] = [];
	const pending = [pattern];
	let charactersRead = 0;

	for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
		charactersRead += next.length;
		if (charactersRead > budget.characters) {
			return leaveAsWritten(pattern);
		}

		const alternatives = splitFirstBrace(next);
		if (!alternatives) {
			expanded.push(next);
			continue;
		}

		// Every pending pattern gives at least one more.
		if (expanded.length + pending.length + alternatives.length > budget.alternatives) {
			return leaveAsWritten(pattern);
		}
		pending.push(...alternatives.reverse());
	}

	budget.alternatives -= expanded.length;
	budget.characters -= charactersRead;
	return expanded;
}

/**
 * Expands every glob of a list with {@link expandBraces}, within one set of limits for the whole list.
 *
 * @param patterns The globs
 * @returns The patterns they spell out, in order
 */
export function expandAllBraces(patterns: string[]): string[] {
	const budget = fullBudget();
	return patterns.flatMap((pattern) => expandBraces(pattern, budget));
}

/** Compiled matchers by list of patterns, so a list applied to every file of a scan is converted once. */
const compiledGlobs = new WeakMap<string[], ((path: string) => boolean)[]>();

/**
 * Matches a whole path against a glob's `*`, `**`, and `?`.
 *
 * Reads the glob once, keeping every point in the path it can have reached, so the work is at most the
 * glob's length times the path's.
 *
 * @param glob A lowercased glob with no `{a,b}` alternations
 * @param path A lowercased, forward-slash path
 * @returns `true` when the glob describes the entire path
 */
function matchesWildcards(glob: string, path: string): boolean {
	// `reached[i]` is 1 when the glob read so far describes the first `i` characters of the path.
	const reached = new Uint8Array(path.length + 1);
	reached[0] = 1;

	for (let globIndex = 0; globIndex < glob.length; globIndex++) {
		const char = glob[globIndex];
		let anyReached = 0;

		if (char === '*') {
			const crossesFolders = glob[globIndex + 1] === '*';
			for (let i = 0; i <= path.length; i++) {
				anyReached ||= reached[i];
				reached[i] = anyReached;
				if (path[i] === '/' && !crossesFolders) {
					anyReached = 0;
				}
			}
			if (crossesFolders) {
				globIndex++;
			}
			continue;
		}

		// Backwards, so each position is read before it is overwritten.
		for (let i = path.length; i > 0; i--) {
			const matches = char === path[i - 1] || (char === '?' && path[i - 1] !== '/');
			reached[i] = matches ? reached[i - 1] : 0;
			anyReached ||= reached[i];
		}
		reached[0] = 0;
		if (!anyReached) {
			return false;
		}
	}

	return reached[path.length] === 1;
}

/**
 * Converts one glob, after brace expansion, to a matcher over a lowercased, forward-slash path.
 *
 * @param pattern A glob with no `{a,b}` alternations
 * @returns The matcher
 */
function compileGlob(pattern: string): (path: string) => boolean {
	const glob = pattern.toLowerCase();
	// Every match contains the text between the wildcards, and looking for it rules out most paths at once.
	const texts = glob.split(/[*?]+/).filter(Boolean);
	const mayMatch = (path: string) => texts.every((text) => path.includes(text));

	if (glob.startsWith('**/') || !glob.includes('/')) {
		// **/ at start means match anywhere; no slash means match the filename only
		return (path) => mayMatch(path) && matchesWildcards(glob, path);
	}

	// / at start means match from root; any other slash, from any directory boundary, the root included
	const rooted = glob.startsWith('/') ? glob : `**/${glob}`;
	return (path) => mayMatch(`/${path}`) && matchesWildcards(rooted, `/${path}`);
}

/**
 * Checks if a file path matches any of the given glob patterns
 *
 * `**` matches across path segments, though a leading `**\/` needs at least one `/` before the rest,
 * so it never matches a bare file name; `*` matches within a segment, `?` matches a single non-slash
 * character, and `{a,b}` matches either alternative. Every other character stands for itself. A list
 * is converted once and reused, so a caller does not change it afterwards.
 *
 * @param filePath The file path to test
 * @param patterns The glob patterns to match against
 * @returns `true` if the path matches any pattern
 */
export function matchesGlobPattern(filePath: string, patterns: string[]): boolean {
	if (!filePath || !Array.isArray(patterns)) {
		return false;
	}

	const normalizedPath = normalizePath(filePath).toLowerCase();

	let matchers = compiledGlobs.get(patterns);
	if (!matchers) {
		matchers = expandAllBraces(patterns.filter((pattern) => typeof pattern === 'string')).map(compileGlob);
		compiledGlobs.set(patterns, matchers);
	}
	return matchers.some((matches) => matches(normalizedPath));
}

/**
 * Resolves a path a setting gives relative to a workspace folder, such as `workspaceWiki.site.logo`.
 *
 * A leading `./` or `/` is ignored, and `.` and `..` segments are resolved before the result is
 * checked, so a value cannot name a file outside the folder.
 *
 * @param root The workspace folder the path is relative to
 * @param value The setting's value
 * @returns The file's URI, or undefined for a blank value or one that leaves the folder
 */
export function resolveSettingPath(root: vscode.Uri, value: string): vscode.Uri | undefined {
	const relative = value.trim().replace(/^\.?\//, '');
	if (!relative) {
		return undefined;
	}
	const uri = vscode.Uri.joinPath(root, relative);
	const base = root.path.replace(/\/$/, '');
	return uri.path === base || uri.path.startsWith(`${base}/`) ? uri : undefined;
}

/**
 * Turns an include pattern into one that matches at any depth.
 *
 * Separators are normalized first: the setting is typed by hand, so a Windows user may write
 * `docs\notes\*.adoc`, which would otherwise read as a bare file name and never match. A pattern
 * naming a file and nothing else (`doc.go`) is anchored to the workspace root by both `findFiles`
 * and `matchesGlobPattern`, which is never what naming a file means here, so it gains a `**\/`
 * prefix. A pattern that already spells out path structure passes through with its separators fixed.
 *
 * @param pattern The include pattern to normalize
 * @returns The search glob, or `''` for invalid input
 */
export function toSearchGlob(pattern: string): string {
	if (!pattern || typeof pattern !== 'string') {
		return '';
	}

	const normalized = normalizePath(pattern);
	return normalized.includes('/') ? normalized : `**/${normalized}`;
}

/**
 * Calculates the depth of a file path (number of directory levels)
 *
 * @param path The file path
 * @returns The number of non-empty path segments
 */
export function getPathDepth(path: string): number {
	if (!path || typeof path !== 'string') {
		return 0;
	}

	const normalized = normalizePath(path);
	const parts = normalized.split('/').filter((part) => part.length > 0);
	return parts.length;
}
