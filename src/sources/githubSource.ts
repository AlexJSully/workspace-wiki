import * as vscode from 'vscode';
import { folderFilter } from './folderFilter';
import { GithubError, type GithubRead, readGithub } from './githubRequest';
import type { ExternalSource, Listing, OpenProgress } from './listedWorkspace';
import { type RepositorySpec, formatRepository, isRepositoryName, isSafeSegment } from './repositorySpec';

/** Listing requests made at most for one repository, out of the 60 an hour GitHub allows without signing in. */
const MAX_LISTING_REQUESTS = 30;
/** Mode Git gives a symbolic link. */
const LINK_MODE = '120000';

/** A repository whose name GitHub confirmed. */
type Repository = Pick<RepositorySpec, 'owner' | 'name'>;

/** One file or folder of a Git tree. */
interface TreeEntry {
	path: string;
	type: 'blob' | 'tree';
	sha: string;
	size?: number;
}

/** The entries of a Git tree. */
interface Tree {
	entries: TreeEntry[];
	/** Whether GitHub left entries out because there are too many. */
	truncated: boolean;
	/** Folders not listed because the settings rule them out, by their path from the folder wanted. */
	skipped?: string[];
}

/**
 * Reads the fields of a value GitHub sent.
 *
 * @param value The value
 * @returns Its fields; none when it is not an object
 */
function fieldsOf(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/**
 * Reports whether a path or branch name holds only plain segments.
 *
 * @param value The value GitHub sent
 * @returns `true` for text whose every segment is safe
 */
function isSafePath(value: unknown): value is string {
	return typeof value === 'string' && value.split('/').every(isSafeSegment);
}

/**
 * Reads JSON from GitHub.
 *
 * @param read What to read
 * @param signal Aborted when the user cancels
 * @returns The value, whose shape is not checked
 */
async function readJson(read: GithubRead, signal?: AbortSignal): Promise<unknown> {
	return JSON.parse(new TextDecoder().decode(await readGithub(read, signal)));
}

/**
 * Reads a Git tree, keeping its files and folders. Symbolic links and submodules, which lead
 * elsewhere, are left out, as is anything malformed.
 *
 * @param repository The repository
 * @param ref The branch, tag, commit, or folder hash
 * @param recursive Whether to list folders inside folders
 * @param signal Aborted when the user cancels
 * @returns The tree
 */
async function readTree(repository: Repository, ref: string, recursive: boolean, signal?: AbortSignal): Promise<Tree> {
	const { tree, truncated } = fieldsOf(await readJson({ kind: 'tree', ...repository, ref, recursive }, signal));
	if (!Array.isArray(tree)) {
		throw new Error('GitHub sent a listing that cannot be read.');
	}
	const entries = tree
		.map(fieldsOf)
		.flatMap(({ path, type, mode, sha, size }): TreeEntry[] =>
			isSafePath(path) && isSafePath(sha) && (type === 'tree' || (type === 'blob' && mode !== LINK_MODE))
				? [{ path, type, sha, ...(typeof size === 'number' && { size }) }]
				: [],
		);
	return { entries, truncated: truncated === true };
}

/**
 * Lists a repository too large for one listing, folder by folder, leaving out folders the settings
 * would not show.
 *
 * @param repository The repository
 * @param ref The branch, tag, or commit
 * @param prefix The folder wanted, ending in `/`, or `''` for all of them
 * @param progress How the opening is followed
 * @returns The files and folders reached, by their path from the repository's root, and whether that
 * is every one wanted
 */
async function readTreeByFolder(
	repository: Repository,
	ref: string,
	prefix: string,
	{ signal, report }: OpenProgress,
): Promise<Tree> {
	const isListed = folderFilter();
	const skipped: string[] = [];
	const isWanted = (path: string) => {
		const folder = `${path}/`;
		// Folders above the one wanted lead to it.
		if (prefix.startsWith(folder)) {
			return true;
		}
		if (!folder.startsWith(prefix)) {
			return false;
		}
		const inside = path.slice(prefix.length);
		if (!isListed(inside)) {
			skipped.push(inside);
			return false;
		}
		return true;
	};

	const entries: TreeEntry[] = [];
	const pending = [{ sha: ref, parent: '' }];
	let requests = 0;
	for (let next = pending.shift(); next; next = pending.shift()) {
		if (requests >= MAX_LISTING_REQUESTS) {
			return { entries, truncated: true, skipped };
		}
		const { sha, parent } = next;
		let recursive = parent !== '' && parent.startsWith(prefix);
		let tree = await readTree(repository, sha, recursive, signal);
		requests++;
		if (recursive && tree.truncated) {
			recursive = false;
			tree = await readTree(repository, sha, false, signal);
			requests++;
		}

		const found = tree.entries.map((entry) => ({ ...entry, path: `${parent}${entry.path}` }));
		entries.push(...found);
		const fileCount = entries.filter(({ type }) => type === 'blob').length;
		report?.(`Listing it folder by folder. Files found so far: ${fileCount}`);
		if (!recursive) {
			const folders = found.filter(({ type, path }) => type === 'tree' && isWanted(path));
			pending.push(...folders.map((folder) => ({ sha: folder.sha, parent: `${folder.path}/` })));
		}
	}
	return { entries, truncated: false, skipped };
}

/**
 * Lists the files of a repository or of a folder in it.
 *
 * @param repository The repository
 * @param ref The branch, tag, or commit
 * @param folder The folder, or undefined for the whole repository
 * @param whole The repository's recursive tree
 * @param progress How the opening is followed
 * @returns The files, by their path from the folder
 * @throws When there is no such folder
 */
async function listFiles(
	repository: Repository,
	ref: string,
	folder: string | undefined,
	whole: Tree,
	progress: OpenProgress = {},
): Promise<Listing> {
	const prefix = folder ? `${folder}/` : '';
	const tree = whole.truncated ? await readTreeByFolder(repository, ref, prefix, progress) : whole;

	const files = new Map<string, number | undefined>();
	for (const { path, type, size } of tree.entries) {
		if (type === 'blob' && path.startsWith(prefix)) {
			files.set(path.slice(prefix.length), size);
		}
	}
	const isThere = !folder || tree.entries.some(({ path, type }) => type === 'tree' && path === folder);
	if (!isThere && !tree.truncated) {
		throw new Error(`${formatRepository(repository)} has no folder “${folder}” at ${ref}.`);
	}
	const { skipped = [] } = tree;
	const outdated = () => skipped.some(folderFilter());
	if (tree.truncated) {
		return {
			files,
			outdated,
			notice: 'This repository is too large to list in full, so some folders are missing. Open one of its folders to see all of that folder.',
		};
	}
	return whole.truncated
		? {
				files,
				outdated,
				notice: 'This repository is too large for one listing, so it was listed folder by folder.',
			}
		: { files };
}

/**
 * Finds the branch or tag an address names when its name holds a `/`, which the address does not mark.
 * The longest name that fits is the one meant, as on github.com, even when a shorter one is there too.
 *
 * @param repository The repository
 * @param address The branch or tag, followed by the folder if one is named
 * @param signal Aborted when the user cancels
 * @returns The branch or tag and the folder, or undefined when there is no such branch or tag
 */
async function splitRef(
	repository: Repository,
	address: string,
	signal?: AbortSignal,
): Promise<{ ref: string; path?: string } | undefined> {
	const prefix = address.split('/').slice(0, 2).join('/');
	const found = await Promise.all(
		(['heads', 'tags'] as const).map(async (type) => {
			const refs = await readJson({ kind: 'refs', ...repository, type, prefix }, signal);
			return (Array.isArray(refs) ? refs : [])
				.map((entry) => fieldsOf(entry).ref)
				.filter(isSafePath)
				.map((ref) => ref.slice(`refs/${type}/`.length));
		}),
	);
	const [ref] = found
		.flat()
		.filter((name) => address === name || address.startsWith(`${name}/`))
		.sort((a, b) => b.length - a.length);
	return ref ? { ref, path: address.slice(ref.length + 1) || undefined } : undefined;
}

/**
 * Reads the tree of the branch, tag, or commit a user named.
 *
 * @param repository The repository
 * @param spec What the user named; the default branch is read when it names none
 * @param signal Aborted when the user cancels
 * @returns The tree, with the branch, tag, or commit and the folder told apart
 * @throws When there is no such branch, tag, or commit
 */
async function readNamedTree(
	repository: Repository,
	{ ref = 'HEAD', path }: RepositorySpec,
	signal?: AbortSignal,
): Promise<{ ref: string; path?: string; tree: Tree }> {
	const [tree, split] = await Promise.allSettled([
		readTree(repository, ref, true, signal),
		path && ref !== 'HEAD' ? splitRef(repository, `${ref}/${path}`, signal) : undefined,
	]);
	if (split.status === 'rejected') {
		throw split.reason;
	}
	if (split.value) {
		return { ...split.value, tree: await readTree(repository, split.value.ref, true, signal) };
	}
	if (tree.status === 'fulfilled') {
		return { ref, path, tree: tree.value };
	}
	const error: unknown = tree.reason;
	if (error instanceof GithubError && error.status === 404) {
		throw new Error(`${formatRepository(repository)} has no branch, tag, or commit named “${ref}”.`, {
			cause: error,
		});
	}
	throw error;
}

/**
 * Reads a repository's current name and default branch.
 *
 * @param spec The repository
 * @param signal Aborted when the user cancels
 * @returns Both, as GitHub spells them
 * @throws When there is no such public repository
 */
async function readRepository(
	spec: RepositorySpec,
	signal?: AbortSignal,
): Promise<{ repository: Repository; defaultBranch: string }> {
	let details: Record<string, unknown>;
	try {
		details = fieldsOf(await readJson({ kind: 'repository', owner: spec.owner, name: spec.name }, signal));
	} catch (error) {
		if (error instanceof GithubError && error.status === 404) {
			throw new Error(
				`There is no public repository ${formatRepository({ owner: spec.owner, name: spec.name })}. To read a private one, clone it yourself and open its folder.`,
				{ cause: error },
			);
		}
		throw error;
	}

	const { full_name: fullName, default_branch: defaultBranch } = details;
	if (typeof fullName !== 'string' || !isRepositoryName(fullName) || !isSafePath(defaultBranch)) {
		throw new Error('GitHub sent repository details that cannot be read.');
	}
	const [owner, name] = fullName.split('/');
	return { repository: { owner, name }, defaultBranch };
}

/**
 * Opens a public GitHub repository, or a folder of one, as a source for the site. Its files' URIs are
 * their addresses on github.com, so nothing but this source can read them and a link to one is a web link.
 *
 * @param spec The repository
 * @param progress How the opening is followed
 * @returns The source, and its files
 * @throws When it is not there, not public, or GitHub does not answer; the message is for the user
 */
export async function openRepository(
	spec: RepositorySpec,
	progress: OpenProgress = {},
): Promise<{ source: ExternalSource; listing: Listing }> {
	const { signal, report } = progress;
	report?.('Reading the file list from GitHub…');
	const [details, named] = await Promise.allSettled([
		readRepository(spec, signal),
		readNamedTree({ owner: spec.owner, name: spec.name }, spec, signal),
	]);
	// A missing repository fails both, and only its details say that it is the repository that is missing.
	if (details.status === 'rejected') {
		throw details.reason;
	}
	if (named.status === 'rejected') {
		throw named.reason;
	}
	const { repository, defaultBranch } = details.value;
	const { path, tree } = named.value;
	const ref = spec.ref ? named.value.ref : defaultBranch;
	const folder = path ? `/${path}` : '';

	const source: ExternalSource = {
		name: formatRepository({ ...repository, ref, path }),
		repository: true,
		root: vscode.Uri.from({
			scheme: 'https',
			authority: 'github.com',
			path: `/${repository.owner}/${repository.name}/blob/${ref}${folder}`,
		}),
		list: async () => listFiles(repository, ref, path, await readTree(repository, ref, true)),
		read: (file) => readGithub({ kind: 'file', ...repository, ref, path: path ? `${path}/${file}` : file }),
	};
	return { source, listing: await listFiles(repository, ref, path, tree, progress) };
}
