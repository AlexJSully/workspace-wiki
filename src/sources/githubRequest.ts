/**
 * The extension's only network access: four read-only GitHub requests.
 */
import { canOpenOtherSources } from '@utils';
import { MAX_FILE_BYTES } from './listedWorkspace';
import { isRepositoryName, isSafeSegment } from './repositorySpec';

/** The reads the extension makes. Each is a GET, and nothing else can be asked for. */
export type GithubRead =
	/** The repository's details: its current name and default branch. */
	| { kind: 'repository'; owner: string; name: string }
	/** The files of a branch, tag, commit, or folder (by its hash). */
	| { kind: 'tree'; owner: string; name: string; ref: string; recursive: boolean }
	/** The branches or tags whose name starts with a prefix. */
	| { kind: 'refs'; owner: string; name: string; type: 'heads' | 'tags'; prefix: string }
	/** One file's contents. */
	| { kind: 'file'; owner: string; name: string; ref: string; path: string };

/** Serves listings and details. */
const API = 'https://api.github.com';
/** Serves file contents. */
const CONTENT = 'https://raw.githubusercontent.com';
/** How long a request may take. */
const TIMEOUT_MS = 30_000;
/** Bytes read of a listing at most; GitHub cuts a listing at 7 MB. */
const MAX_LISTING_BYTES = 20 * 1024 * 1024;

/** What to tell the user when the setting stops a source from being read or opened. */
export const TURNED_OFF = 'Opening other sources is turned off in the settings.';

/** A request GitHub answered with a failure. */
export class GithubError extends Error {
	/**
	 * @param message What to tell the user
	 * @param status The HTTP status
	 */
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = 'GithubError';
	}
}

/**
 * Encodes a path for a URL.
 *
 * @param path The path, with `/` between segments
 * @returns The path with each segment percent-encoded
 * @throws When a segment could lead anywhere but to a file or folder of that name
 */
function encodePath(path: string): string {
	const segments = path.split('/');
	if (!segments.every(isSafeSegment)) {
		throw new Error('GitHub was not asked: the path is not valid.');
	}
	return segments.map(encodeURIComponent).join('/');
}

/**
 * Builds the address of a read.
 *
 * @param read The read
 * @returns The address, always on one of GitHub's two hosts
 * @throws When a part of the read is not valid
 */
function addressOf(read: GithubRead): string {
	const repository = `${read.owner}/${read.name}`;
	if (!isRepositoryName(repository)) {
		throw new Error('GitHub was not asked: the repository name is not valid.');
	}
	switch (read.kind) {
		case 'repository':
			return `${API}/repos/${repository}`;
		case 'tree': {
			// The whole name is one segment here, so its slashes are encoded too.
			const ref = encodePath(read.ref).replaceAll('/', '%2F');
			return `${API}/repos/${repository}/git/trees/${ref}${read.recursive ? '?recursive=1' : ''}`;
		}
		case 'refs':
			return `${API}/repos/${repository}/git/matching-refs/${read.type}/${encodePath(read.prefix)}`;
		case 'file':
			return `${CONTENT}/${repository}/${encodePath(read.ref)}/${encodePath(read.path)}`;
	}
}

/**
 * Says when GitHub accepts requests again, from a refused response.
 *
 * @param headers The response's headers
 * @returns A sentence with the time, or without one when GitHub did not say
 */
function describeRateLimit(headers: Headers): string {
	const wait = Number(headers.get('retry-after') ?? NaN);
	const reset = Number(headers.get('x-ratelimit-reset') ?? NaN);
	const at = Number.isFinite(wait) ? Date.now() + wait * 1000 : reset * 1000;
	const limit = 'GitHub’s limit for requests made without signing in is used up.';
	return Number.isFinite(at)
		? `${limit} Try again after ${new Date(at).toLocaleTimeString()}.`
		: `${limit} Try again later.`;
}

/**
 * Turns a failed response into an error for the user.
 *
 * @param response The response
 * @returns The error
 */
function failureOf({ status, headers }: Response): GithubError {
	const limited =
		status === 429 ||
		(status === 403 && (headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after')));
	if (limited) {
		return new GithubError(describeRateLimit(headers), status);
	}
	if (status === 404) {
		return new GithubError('GitHub has nothing public at that address.', status);
	}
	if (status === 409) {
		return new GithubError('The repository is empty.', status);
	}
	return new GithubError(`GitHub answered with an error (HTTP ${status}).`, status);
}

/**
 * Reads a response, stopping as soon as it is larger than allowed.
 *
 * @param response The response
 * @param maxBytes The most to read
 * @returns The bytes
 * @throws When there are more
 */
async function readBody(response: Response, maxBytes: number): Promise<Uint8Array> {
	const reader = response.body?.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
		size += part.value.length;
		if (size > maxBytes) {
			await reader?.cancel();
			throw new Error(`It is larger than the ${maxBytes / 1024 / 1024} MB that is read.`);
		}
		chunks.push(part.value);
	}

	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return bytes;
}

/**
 * Creates a promise that fails once a request has to stop. VS Code's `fetch` loads the system's
 * certificates before it looks at a signal, so a signal alone does not end the wait.
 *
 * @param limit Aborted when the time is up
 * @param cancel Aborted when the user cancels
 * @returns The promise, which never resolves
 */
function failWhenStopped(limit: AbortSignal, cancel?: AbortSignal): Promise<never> {
	return new Promise((_resolve, reject) => {
		limit.addEventListener('abort', () =>
			reject(new Error('It took too long to connect to GitHub and get an answer.', { cause: limit.reason })),
		);
		cancel?.addEventListener('abort', () => reject(cancel.reason));
	});
}

/**
 * Reads from GitHub.
 *
 * Sends no credential, cookie, or referrer, refuses redirects, which could lead to another host, and
 * keeps nothing on disk. Refuses to run while the `workspaceWiki.site.openOtherSources` setting is off.
 *
 * @param read What to read
 * @param cancel Aborted when the user cancels, which ends the request
 * @returns The response's bytes
 * @throws {GithubError} When GitHub answers with a failure
 */
export async function readGithub(read: GithubRead, cancel?: AbortSignal): Promise<Uint8Array> {
	cancel?.throwIfAborted();
	if (!canOpenOtherSources()) {
		throw new Error(TURNED_OFF);
	}
	const address = addressOf(read);
	const { origin, href } = new URL(address);
	// Parsing rewrites an address that means something other than what it spells.
	if ((origin !== API && origin !== CONTENT) || href !== address) {
		throw new Error('GitHub was not asked: the address is not valid.');
	}

	const limit = AbortSignal.timeout(TIMEOUT_MS);
	const stopped = failWhenStopped(limit, cancel);
	const answer = fetch(address, {
		method: 'GET',
		credentials: 'omit',
		redirect: 'error',
		referrerPolicy: 'no-referrer',
		cache: 'no-store',
		signal: cancel ? AbortSignal.any([limit, cancel]) : limit,
	}).catch((error: unknown) => {
		throw new Error(
			'GitHub could not be reached, or sent the request elsewhere, which is not followed. Check the connection, and that the repository was not renamed.',
			{ cause: error },
		);
	});
	const response = await Promise.race([stopped, answer]);
	if (!response.ok) {
		throw failureOf(response);
	}
	const maxBytes = read.kind === 'file' ? MAX_FILE_BYTES : MAX_LISTING_BYTES;
	return Promise.race([stopped, readBody(response, maxBytes)]);
}
