import { decodeSafely } from '@docsReader/webview/helpers';

/** A GitHub repository, or a folder of one, as the user named it. */
export interface RepositorySpec {
	/** The account that owns the repository. */
	owner: string;
	/** The repository's name. */
	name: string;
	/**
	 * The branch, tag, or commit; the default branch when absent. Only its first segment, since an
	 * address does not say where a name such as `release/1.0` ends and the folder starts.
	 */
	ref?: string;
	/** The folder to show, or the rest of a branch name followed by the folder; the whole repository when absent. */
	path?: string;
}

/** Hosts a web address may name. */
const GITHUB_HOSTS = new Set(['github.com', 'www.github.com']);
/** Account names, including the `name_company` form managed accounts have. */
const OWNER = /^[a-z\d][\w-]{0,99}$/i;
/** Repository names. `.` and `..` are refused by {@link isSafeSegment}. */
const NAME = /^[\w.-]{1,100}$/;
/** A `.` or `..` path segment, written plainly or percent-encoded, anywhere in an address. */
const DOT_SEGMENT = /(^|[\\/])(\.|%2e){1,2}([\\/?#]|$)/i;

const FORMS = 'Enter owner/name, owner/name@branch, owner/name/folder, or a github.com address.';

/**
 * Reports whether a path segment names a file or folder and nothing else.
 *
 * @param segment The decoded segment
 * @returns `false` when it is empty, `.`, or `..`, or holds a separator or a control character
 */
export function isSafeSegment(segment: string): boolean {
	return segment !== '' && segment !== '.' && segment !== '..' && !/[\\/\p{Cc}]/u.test(segment);
}

/**
 * Reports whether text names a repository as GitHub writes it: `owner/name`.
 *
 * @param fullName The text
 * @returns `true` when both parts are valid names
 */
export function isRepositoryName(fullName: string): boolean {
	const [owner, name, ...rest] = fullName.split('/');
	return rest.length === 0 && OWNER.test(owner) && NAME.test(name ?? '') && isSafeSegment(name);
}

/**
 * Checks the parts of an address and assembles them.
 *
 * @param owner The account
 * @param rawName The repository, with or without `.git`
 * @param rest The segments after the repository
 * @param hasRef Whether the first of those is a branch, tag, or commit
 * @returns The repository named
 * @throws When a part is not a valid name
 */
function assemble(owner: string, rawName: string, rest: string[], hasRef: boolean): RepositorySpec {
	const name = rawName.replace(/\.git$/i, '');
	if (!isRepositoryName(`${owner}/${name}`)) {
		throw new Error(`That is not a GitHub repository. ${FORMS}`);
	}
	const segments = rest.at(-1) === '' ? rest.slice(0, -1) : rest;
	if ((hasRef && segments.length === 0) || !segments.every(isSafeSegment)) {
		throw new Error(`That address holds a branch or folder name that is not valid. ${FORMS}`);
	}
	const [ref, path] = hasRef ? [segments[0], segments.slice(1)] : [undefined, segments];
	return { owner, name, ...(ref && { ref }), ...(path.length > 0 && { path: path.join('/') }) };
}

/**
 * Reads a `github.com` web address.
 *
 * @param address The address
 * @returns The repository named
 * @throws When it is not the address of a repository or of a folder in one
 */
function parseWebAddress(address: string): RepositorySpec {
	const url = new URL(address);
	if (url.username || url.password) {
		throw new Error('Remove the user name or token from that address. It is never needed, and was not saved.');
	}
	if (!GITHUB_HOSTS.has(url.hostname) || url.port) {
		throw new Error(`Only repositories on github.com can be opened. ${FORMS}`);
	}

	// Decoded before splitting, so an encoded slash separates segments as a plain one does.
	const [owner = '', name = '', view, ...rest] = decodeSafely(url.pathname.slice(1)).split('/');
	if (!view) {
		return assemble(owner, name, [], false);
	}
	if (view === 'blob') {
		throw new Error('That address is a single file. Enter the address of its folder or repository.');
	}
	if (view !== 'tree') {
		throw new Error(`That address is not a repository, branch, or folder. ${FORMS}`);
	}
	return assemble(owner, name, rest, true);
}

/**
 * Reads the repository a user typed: `owner/name`, `owner/name/folder`, `owner/name@ref`,
 * `owner/name@ref/folder`, a `github.com` repository, branch, or folder address, or the
 * `git@github.com:owner/name.git` clone address.
 *
 * @param input The text typed
 * @returns The repository named
 * @throws When the text is anything else; the message is written for the user and never repeats the
 * text, which may hold a token
 */
export function parseRepository(input: string): RepositorySpec {
	const text = input.trim();
	if (DOT_SEGMENT.test(text)) {
		throw new Error(`An address cannot hold "." or ".." folders. ${FORMS}`);
	}
	if (/^https?:\/\//i.test(text) || /^(www\.)?github\.com\//i.test(text)) {
		const address = /^https?:/i.test(text) ? text : `https://${text}`;
		if (!URL.canParse(address) || /%(?![\da-f]{2})/i.test(address)) {
			throw new Error(`That address is not valid. ${FORMS}`);
		}
		return parseWebAddress(address);
	}

	const clone = /^git@github\.com:([^/]+)\/([^/]+)$/i.exec(text);
	if (clone) {
		return assemble(clone[1], clone[2], [], false);
	}

	const short = /^([^/@:]+)\/([^/@:]+)(?:([@/])(.*))?$/.exec(text);
	if (!short) {
		throw new Error(FORMS);
	}
	const [, owner, name, separator, rest] = short;
	return assemble(owner, name, separator && rest ? rest.split('/') : [], separator === '@');
}

/**
 * Writes a repository the way {@link parseRepository} reads it, which is also how the Docs Reader names it.
 *
 * @param spec The repository
 * @returns `owner/name`, with `@ref` and `/folder` where it has them
 */
export function formatRepository({ owner, name, ref, path }: RepositorySpec): string {
	return `${owner}/${name}${ref ? `@${ref}` : ''}${path ? `/${path}` : ''}`;
}
