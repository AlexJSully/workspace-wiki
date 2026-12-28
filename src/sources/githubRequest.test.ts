import { type GithubRead, readGithub } from './githubRequest';
import { MAX_FILE_BYTES } from './listedWorkspace';

const REPOSITORY = { owner: 'acme', name: 'docs' };
const FILE: GithubRead = { kind: 'file', ...REPOSITORY, ref: 'main', path: 'README.md' };

/** The network is the boundary: no test may reach GitHub. */
function mockFetch(respond: () => Response | Promise<Response>) {
	return jest.spyOn(globalThis, 'fetch').mockImplementation(async () => respond());
}

describe('readGithub', () => {
	test.each<{ read: GithubRead; address: string }>([
		{ read: { kind: 'repository', ...REPOSITORY }, address: 'https://api.github.com/repos/acme/docs' },
		{
			read: { kind: 'tree', ...REPOSITORY, ref: 'release/1.0', recursive: true },
			address: 'https://api.github.com/repos/acme/docs/git/trees/release%2F1.0?recursive=1',
		},
		{
			read: { kind: 'refs', ...REPOSITORY, type: 'heads', prefix: 'release/1.0' },
			address: 'https://api.github.com/repos/acme/docs/git/matching-refs/heads/release/1.0',
		},
		{
			read: { kind: 'file', ...REPOSITORY, ref: 'release/1.0', path: 'My Docs/a?b#c.md' },
			address: 'https://raw.githubusercontent.com/acme/docs/release/1.0/My%20Docs/a%3Fb%23c.md',
		},
	])('asks for $address without credentials, a body, or following redirects', async ({ read, address }) => {
		const fetch = mockFetch(() => new Response('ok'));

		await expect(readGithub(read)).resolves.toEqual(new TextEncoder().encode('ok'));

		expect(fetch.mock.calls).toEqual([
			[
				address,
				{
					method: 'GET',
					credentials: 'omit',
					redirect: 'error',
					referrerPolicy: 'no-referrer',
					cache: 'no-store',
					signal: expect.any(AbortSignal),
				},
			],
		]);
	});

	test.each<{ description: string; read: GithubRead }>([
		{ description: 'a parent folder', read: { ...FILE, path: '../../../other/repo/main/x' } },
		{ description: 'an empty path', read: { ...FILE, path: '' } },
		{ description: 'a backslash', read: { ...FILE, path: 'a\\..\\b' } },
		{ description: 'a branch that climbs', read: { ...FILE, ref: '..' } },
		{
			description: 'another endpoint as the name',
			read: { kind: 'repository', owner: 'acme', name: 'docs/issues' },
		},
		{ description: 'a host as the owner', read: { kind: 'repository', owner: '@evil.example', name: 'x' } },
	])('sends nothing for $description', async ({ read }) => {
		const fetch = mockFetch(() => new Response('ok'));

		await expect(readGithub(read)).rejects.toThrow('GitHub was not asked');

		expect(fetch).not.toHaveBeenCalled();
	});

	it('sends nothing while the setting is off', async () => {
		const vscode = require('vscode');
		vscode.workspace.getConfiguration.mockReturnValueOnce({
			get: (key: string) => key !== 'docsReader.openOtherSources',
		});
		const fetch = mockFetch(() => new Response('ok'));

		await expect(readGithub(FILE)).rejects.toThrow('turned off');

		expect(fetch).not.toHaveBeenCalled();
	});

	const inAnHour = Math.floor(Date.now() / 1000) + 3600;
	const resetTime = new Date(inAnHour * 1000).toLocaleTimeString();
	test.each<{ description: string; status: number; headers?: Record<string, string>; message: string }>([
		{
			description: 'a used-up limit with its reset time',
			status: 403,
			headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(inAnHour) },
			message: `Try again after ${resetTime}.`,
		},
		{ description: 'too many requests', status: 429, message: 'Try again later.' },
		{ description: 'nothing there', status: 404, message: 'nothing public at that address' },
		{ description: 'an empty repository', status: 409, message: 'empty' },
		{ description: 'a refusal that is not the limit', status: 403, message: 'HTTP 403' },
	])('explains $description', async ({ status, headers, message }) => {
		mockFetch(() => new Response('{}', { status, headers }));

		await expect(readGithub(FILE)).rejects.toMatchObject({ status, message: expect.stringContaining(message) });
	});

	it('counts a requested wait from now', async () => {
		jest.spyOn(Date, 'now').mockReturnValue(0);
		mockFetch(() => new Response('', { status: 429, headers: { 'retry-after': '60' } }));

		await expect(readGithub(FILE)).rejects.toThrow(new Date(60_000).toLocaleTimeString());
	});

	it('explains a refused redirect or no connection and keeps the cause', async () => {
		const error = new TypeError('fetch failed');
		mockFetch(() => Promise.reject(error));

		await expect(readGithub(FILE)).rejects.toMatchObject({
			message: expect.stringContaining('not followed'),
			cause: error,
		});
	});

	/** VS Code's `fetch` prepares the connection before it looks at the signal, so it can outlast one. */
	const unanswered = () => new Promise<Response>(() => {});
	const unfinished = () => new Response(new ReadableStream());

	test.each([
		{ description: 'before an answer', respond: unanswered },
		{ description: 'during the answer', respond: unfinished },
	])('gives up at the time limit $description, though fetch does not', async ({ respond }) => {
		const limit = new AbortController();
		const timeout = jest.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
		mockFetch(respond);

		const read = readGithub(FILE);
		limit.abort(new Error('time is up'));

		await expect(read).rejects.toMatchObject({
			message: expect.stringContaining('took too long'),
			cause: limit.signal.reason,
		});
		expect(timeout).toHaveBeenCalledWith(30_000);
	});

	it('stops as soon as the user cancels, and aborts the request', async () => {
		const cancel = new AbortController();
		const fetch = mockFetch(unanswered);

		const read = readGithub(FILE, cancel.signal);
		cancel.abort(new Error('cancelled'));

		await expect(read).rejects.toBe(cancel.signal.reason);
		expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
	});

	it('sends nothing once the user has cancelled', async () => {
		const fetch = mockFetch(() => new Response('ok'));

		await expect(readGithub(FILE, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });

		expect(fetch).not.toHaveBeenCalled();
	});

	it('stops reading a file past the limit', async () => {
		const chunk = new Uint8Array(1024 * 1024);
		let sent = 0;
		const cancelled = jest.fn();
		const endless = new ReadableStream({
			pull: (controller) => {
				sent += chunk.length;
				controller.enqueue(chunk);
			},
			cancel: cancelled,
		});
		mockFetch(() => new Response(endless));

		await expect(readGithub(FILE)).rejects.toThrow('larger than the 10 MB');

		expect(cancelled).toHaveBeenCalled();
		expect(sent).toBeLessThan(MAX_FILE_BYTES + 4 * chunk.length);
	});
});
