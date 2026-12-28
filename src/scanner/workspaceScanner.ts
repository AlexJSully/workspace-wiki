import { WorkspaceLike } from '@types';
import { matchesGlobPattern, normalizePath, toSearchGlob } from '@utils';
import * as vscode from 'vscode';
import { buildIgnoreIndex } from './gitignore';

/** Extensions scanned when the setting is missing or malformed. */
const DEFAULT_EXTENSIONS = ['md', 'markdown', 'mdx', 'txt'];
/** Patterns excluded when the setting is missing. */
const DEFAULT_EXCLUDE_GLOBS = ['**/node_modules/**', '**/.git/**'];
/** Include patterns used when the setting is missing: none, so extensions alone decide the scan. */
const DEFAULT_INCLUDE_GLOBS: string[] = [];
/** Directory levels searched when the setting is missing; matches the `package.json` default. */
const DEFAULT_MAX_SEARCH_DEPTH = 10;
/** Extensions that make extensionless `README` files worth searching for. */
const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdx'];

/** A pattern for one file name, or one ending, at any depth: `**\/README` or `**\/*.md`. */
const NAME_PATTERN = /^\*\*\/(\*?[^*?{}[\],/\\]+)$/;

/** Resolved `workspaceWiki.*` settings that shape a scan. */
interface ScanSettings {
	supportedExtensions: string[];
	includeGlobs: string[];
	excludeGlobs: string[];
	maxSearchDepth: number;
	showIgnoredFiles: boolean;
	showHiddenFiles: boolean;
}

function asStringArray(value: unknown, fallback: string[]): string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === 'string') ? value : fallback;
}

/**
 * Reads the settings that shape a scan. Values are type-checked, not just coalesced: settings come
 * from user JSON, where a string in place of a number would silently disable a filter.
 *
 * @param workspace The workspace abstraction providing optional `getConfiguration`
 * @returns The resolved settings, with any unset or malformed value replaced by its default
 */
export function readSettings(workspace: WorkspaceLike): ScanSettings {
	const settings: ScanSettings = {
		supportedExtensions: DEFAULT_EXTENSIONS,
		includeGlobs: DEFAULT_INCLUDE_GLOBS,
		excludeGlobs: DEFAULT_EXCLUDE_GLOBS,
		maxSearchDepth: DEFAULT_MAX_SEARCH_DEPTH,
		showIgnoredFiles: false,
		showHiddenFiles: false,
	};

	if (!workspace.getConfiguration) {
		return settings;
	}

	const config = workspace.getConfiguration('workspaceWiki');

	settings.supportedExtensions = asStringArray(config.get('supportedExtensions'), DEFAULT_EXTENSIONS);
	settings.includeGlobs = asStringArray(config.get('includeGlobs'), DEFAULT_INCLUDE_GLOBS);
	settings.excludeGlobs = asStringArray(config.get('excludeGlobs'), DEFAULT_EXCLUDE_GLOBS);

	// 0 is meaningful: it disables depth filtering, so it must survive the fallback.
	const maxSearchDepth = config.get('maxSearchDepth');
	settings.maxSearchDepth =
		typeof maxSearchDepth === 'number' && Number.isFinite(maxSearchDepth) && maxSearchDepth >= 0
			? maxSearchDepth
			: DEFAULT_MAX_SEARCH_DEPTH;

	const showIgnoredFiles = config.get('showIgnoredFiles');
	settings.showIgnoredFiles = typeof showIgnoredFiles === 'boolean' ? showIgnoredFiles : false;

	const showHiddenFiles = config.get('showHiddenFiles');
	settings.showHiddenFiles = typeof showHiddenFiles === 'boolean' ? showHiddenFiles : false;

	return settings;
}

/**
 * Builds the search patterns for a scan.
 *
 * @param supportedExtensions The extensions to search for
 * @param includeGlobs Extra file names or patterns to search for, normalized so a bare name matches at any depth
 * @returns The patterns to pass to `findFiles`, in search order
 */
export function buildPatterns(supportedExtensions: string[], includeGlobs: string[]): string[] {
	const patterns = supportedExtensions.map((ext) => `**/*.${ext}`);

	const hasMarkdown = supportedExtensions.some((ext) => MARKDOWN_EXTENSIONS.includes(ext.toLowerCase()));
	if (hasMarkdown) {
		// README (no extension) at any depth, case-insensitive
		patterns.push('**/README');
		patterns.push('**/readme');
	}

	patterns.push(...includeGlobs.map(toSearchGlob).filter((pattern) => pattern));

	return patterns;
}

/**
 * Joins the patterns that name a file at any depth into one, since each search walks the whole workspace.
 * A pattern with a folder or other glob characters stays on its own, so a malformed one affects no other.
 * The group holds whole patterns, which `createListedWorkspace` splits however many there are.
 *
 * @param patterns The patterns from {@link buildPatterns}
 * @returns The searches to make, each with the patterns it stands for
 */
function joinPatterns(patterns: string[]): { search: string; patterns: string[] }[] {
	const joined = patterns.filter((pattern) => NAME_PATTERN.test(pattern));
	if (joined.length < 2) {
		return patterns.map((pattern) => ({ search: pattern, patterns: [pattern] }));
	}

	const alone = patterns.filter((pattern) => !NAME_PATTERN.test(pattern));
	return [
		{ search: `{${joined.join(',')}}`, patterns: joined },
		...alone.map((pattern) => ({ search: pattern, patterns: [pattern] })),
	];
}

/**
 * Finds which of the patterns a search stands for found a file.
 *
 * @param uri The file
 * @param patterns The patterns; each matches {@link NAME_PATTERN} when there are several
 * @returns The first pattern that matches in any case, or the first of all when none does
 */
function patternOf(uri: vscode.Uri, patterns: string[]): string {
	if (patterns.length === 1) {
		return patterns[0];
	}

	// Only `/` separates a URI's path; a backslash is part of the name.
	const fileName = (uri.path.split('/').pop() ?? '').toLowerCase();
	const matches = (pattern: string): boolean => {
		const name = pattern.replace(NAME_PATTERN, '$1').toLowerCase();
		return name.startsWith('*') ? fileName.endsWith(name.slice(1)) : fileName === name;
	};
	return patterns.find(matches) ?? patterns[0];
}

/**
 * Finds the documentation files to show in the tree.
 *
 * Searches the configured `supportedExtensions`, the `includeGlobs` patterns, plus extensionless
 * `README` when Markdown is enabled, then drops anything excluded by `excludeGlobs`, a `.gitignore`,
 * a dot-prefixed path segment, or `maxSearchDepth`. `showIgnoredFiles` disables the
 * first two filters and `showHiddenFiles` the third. Every match passes through the same filters, so an
 * include pattern widens what is searched for without escaping what is filtered out.
 *
 * @param workspace The workspace abstraction providing `findFiles`, `workspaceFolders`, `asRelativePath`, `fs`, and optional `getConfiguration`
 * @returns Promise resolving to the matching file URIs, in pattern order and deduplicated by `uri.toString()`
 */
export async function scanWorkspaceDocs(workspace: WorkspaceLike): Promise<vscode.Uri[]> {
	const { supportedExtensions, includeGlobs, excludeGlobs, maxSearchDepth, showIgnoredFiles, showHiddenFiles } =
		readSettings(workspace);

	const patterns = buildPatterns(supportedExtensions, includeGlobs);
	const exclude = !showIgnoredFiles && excludeGlobs.length > 0 ? `{${excludeGlobs.join(',')}}` : undefined;
	const searches = joinPatterns(patterns);
	const [ignoreIndex, ...results] = await Promise.all([
		// findFiles takes a single glob with no way to spell negation, so .gitignore is resolved
		// separately and applied as a filter below. A repository lists only what was committed, which
		// a .gitignore has no say over.
		showIgnoredFiles || workspace.external?.repository ? null : buildIgnoreIndex(workspace, excludeGlobs),
		...searches.map(({ search }) => workspace.findFiles(search, exclude, undefined)),
	]);

	// The order of the files decides between equal titles in the tree, so it follows the patterns.
	const found = patterns.map((): vscode.Uri[] => []);
	for (const [index, uris] of results.entries()) {
		for (const uri of uris ?? []) {
			found[patterns.indexOf(patternOf(uri, searches[index].patterns))].push(uri);
		}
	}

	// Patterns overlap by design once include globs are configured, and a URI reaching the tree twice
	// would render twice and collide in the provider's node map, where the last write wins.
	const seen = new Set<string>();
	const documents: vscode.Uri[] = [];
	for (const [index, pattern] of patterns.entries()) {
		let uris = found[index];

		// For README (no extension), filter to only files named exactly 'README' (case-insensitive, no extension)
		if (pattern === '**/README' || pattern === '**/readme') {
			uris = uris.filter((uri: vscode.Uri) => {
				const fileName = uri.path.split('/').pop() || '';
				return /^readme$/i.test(fileName);
			});
		}

		uris = uris.filter((uri: vscode.Uri) => {
			// Measured from the file's own workspace folder, so the folders above it hide nothing.
			const path = normalizePath(workspace.asRelativePath(uri, false));
			const segments = path.split('/');
			return (
				// The leading slash lets `**/name/**` match a folder at the top of the workspace.
				(showIgnoredFiles || !matchesGlobPattern(`/${path}`, excludeGlobs)) &&
				!ignoreIndex?.isIgnored(uri) &&
				(showHiddenFiles || !segments.some((seg: string) => seg.startsWith('.') && seg.length > 1)) &&
				(maxSearchDepth === 0 || segments.length <= maxSearchDepth)
			);
		});

		for (const uri of uris) {
			const key = uri.toString();
			if (seen.has(key)) {
				continue;
			}

			seen.add(key);
			documents.push(uri);
		}
	}

	return documents;
}
