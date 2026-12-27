/** A repository the fake GitHub serves. */
export interface FakeRepository {
	/** Its current name; `acme/docs` by default. */
	fullName?: string;
	/** Its branches, the default one first; `main` alone by default. */
	branches?: string[];
	/** Its tags; none by default. */
	tags?: string[];
	/** File contents by path. */
	files: Record<string, string>;
	/** Paths of symbolic links in it; one can be the only entry of its folder. */
	links?: string[];
	/** Entries past which a recursive listing is cut short; none by default. */
	limit?: number;
}

/** One request the extension made. */
export interface FakeRequest {
	/** The address asked for. */
	address: string;
	/** The options it was asked with. */
	init: RequestInit;
}

/**
 * Creates a `fetch` answering as GitHub does for one repository, so the tests need no network. A
 * folder's hash is `tree-` and its path.
 *
 * @param repository The repository
 * @returns The `fetch`, and every request it received
 */
export function createFakeGithub({
	fullName = 'acme/docs',
	branches = ['main'],
	tags = [],
	files,
	links = [],
	limit,
}: FakeRepository) {
	const requests: FakeRequest[] = [];
	const refs = { heads: branches, tags };
	const api = `https://api.github.com/repos/${fullName}`;
	const content = `https://raw.githubusercontent.com/${fullName}`;
	const json = (value: unknown) => new Response(JSON.stringify(value));

	const listTree = (folder: string, recursive: boolean) => {
		const entries = new Map<string, object>();
		for (const path of [...Object.keys(files), ...links]) {
			if (!path.startsWith(folder)) {
				continue;
			}
			const segments = path.slice(folder.length).split('/');
			for (let depth = 1; depth < (recursive ? segments.length : Math.min(segments.length, 2)); depth++) {
				const name = segments.slice(0, depth).join('/');
				entries.set(name, { path: name, mode: '040000', type: 'tree', sha: `tree-${folder}${name}` });
			}
			if (recursive || segments.length === 1) {
				const mode = links.includes(path) ? '120000' : '100644';
				const name = segments.join('/');
				entries.set(name, { path: name, mode, type: 'blob', sha: 'blob', size: files[path]?.length ?? 0 });
			}
		}
		const tree = [...entries.values()];
		const truncated = recursive && limit !== undefined && tree.length > limit;
		return json({ tree: truncated ? tree.slice(0, limit) : tree, truncated });
	};

	const answer = (address: string): Response => {
		if (address === api) {
			return json({ full_name: fullName, default_branch: branches[0] });
		}
		const [, tree, query] = /\/git\/trees\/([^?]+)(\?recursive=1)?$/.exec(address) ?? [];
		if (tree && address.startsWith(api)) {
			const ref = decodeURIComponent(tree);
			if (ref === 'HEAD' || branches.includes(ref) || tags.includes(ref)) {
				return listTree('', query !== undefined);
			}
			if (ref.startsWith('tree-')) {
				return listTree(`${ref.slice('tree-'.length)}/`, query !== undefined);
			}
		}
		for (const type of ['heads', 'tags'] as const) {
			const matching = `${api}/git/matching-refs/${type}/`;
			if (address.startsWith(matching)) {
				const prefix = decodeURIComponent(address.slice(matching.length));
				const names = refs[type].filter((name) => name.startsWith(prefix));
				return json(names.map((name) => ({ ref: `refs/${type}/${name}` })));
			}
		}
		const branch = branches.find((name) => address.startsWith(`${content}/${name}/`));
		const file = branch && files[decodeURIComponent(address.slice(`${content}/${branch}/`.length))];
		return file === undefined || file === '' ? new Response('', { status: 404 }) : new Response(file);
	};

	return {
		requests,
		fetch: (async (address: string, init: RequestInit = {}) => {
			requests.push({ address, init });
			return answer(address);
		}) as typeof globalThis.fetch,
	};
}
