import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ExtensionContext } from 'vscode';
import { createFakeGithub } from '../test/github';
import { createMockUri } from '../test/mocks';
import { EXTENSION, panelAt, sent, settle } from '../test/reader';
import { ExternalReaders } from './openSource';

const vscode = require('vscode');

const ROOT = 'https://github.com/acme/docs/blob/main';
const FILES = { 'README.md': '# Home', 'docs/guide.md': '# Guide' };

/** What the extension keeps between sessions. */
let saved: Record<string, unknown>;
let readers: ExternalReaders;
let github: ReturnType<typeof createFakeGithub>;
const log = jest.fn();

beforeEach(() => {
	saved = {};
	const globalState = {
		get: (key: string) => saved[key],
		update: async (key: string, value: unknown) => {
			saved[key] = value;
		},
	} as unknown as ExtensionContext['globalState'];
	readers = new ExternalReaders({ extensionUri: EXTENSION, globalState }, log);
	github = createFakeGithub({ files: FILES });
	jest.spyOn(globalThis, 'fetch').mockImplementation(github.fetch);
});

/** Answers the command's list with the entry whose label holds some text, and returns every label. */
function choose(text: string): string[] {
	const labels: string[] = [];
	vscode.window.showQuickPick.mockImplementationOnce(async (choices: { label: string }[]) => {
		labels.push(...choices.map(({ label }) => label));
		return choices.find(({ label }) => label.includes(text));
	});
	return labels;
}

/** Runs the command, typing an address and agreeing to contact GitHub. */
async function openRepository(address = 'acme/docs'): Promise<void> {
	choose('GitHub repository');
	vscode.window.showInputBox.mockResolvedValueOnce(address);
	vscode.window.showWarningMessage.mockResolvedValueOnce('Open');
	await readers.open();
}

/** Runs the command, choosing a folder in the dialog. */
async function openFolder(uri: string): Promise<void> {
	choose('Folder on disk');
	vscode.window.showOpenDialog.mockResolvedValueOnce([createMockUri(uri)]);
	await readers.open();
}

/** Turns the setting that allows other sources off. */
function turnOff(): void {
	const get = (key: string, fallback?: unknown) => (key === 'docsReader.openOtherSources' ? false : fallback);
	vscode.workspace.getConfiguration.mockReturnValueOnce({ get });
}

/** Runs something with settings changed from their defaults. */
async function withSettings(settings: Record<string, unknown>, run: () => Promise<void>): Promise<void> {
	const { getConfiguration } = vscode.workspace;
	const before = getConfiguration.getMockImplementation();
	getConfiguration.mockImplementation(() => ({
		get: (key: string, fallback?: unknown) => settings[key] ?? fallback,
	}));
	try {
		await run();
	} finally {
		getConfiguration.mockImplementation(before);
	}
}

describe('ExternalReaders.open', () => {
	it('opens a repository in a tab named after it', async () => {
		await openRepository();
		panelAt().receive({ type: 'ready' });
		await settle();

		expect(vscode.window.createWebviewPanel.mock.calls[0][1]).toBe('acme/docs@main');
		expect(sent(panelAt(), 'init')[0].reader).toMatchObject({ external: { id: ROOT, repository: true } });
		expect(readers.find(ROOT)?.openTabs).toHaveLength(1);
	});

	it('asks GitHub nothing before the user agrees, naming the repository', async () => {
		choose('GitHub repository');
		vscode.window.showInputBox.mockResolvedValueOnce('https://github.com/acme/docs');

		await readers.open();

		const [message, { modal, detail }] = vscode.window.showWarningMessage.mock.calls[0];
		expect(message).toBe('Read acme/docs from GitHub?');
		expect(modal).toBe(true);
		expect(detail).toContain('IP address');
		expect(detail).toContain('a search reads');
		expect(github.requests).toEqual([]);
		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
		expect(saved).toEqual({});
	});

	it('does nothing but say why while the setting is off', async () => {
		turnOff();

		await readers.open();

		expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
			'Opening the Docs Reader for other repositories and folders is turned off by the “Workspace Wiki › Docs Reader: Open Other Sources” setting.',
		);
		expect(vscode.window.showQuickPick).not.toHaveBeenCalled();
		expect(github.requests).toEqual([]);
	});

	it('names the Docs Reader in the list, the address box, and the folder dialog', async () => {
		choose('GitHub repository');
		await readers.open();
		choose('Folder on disk');
		await readers.open();

		expect(vscode.window.showQuickPick.mock.calls[0][1].title).toBe('Open Docs Reader for a Repository or Folder');
		expect(vscode.window.showInputBox.mock.calls[0][0].title).toBe('Open Docs Reader for a Repository');
		expect(vscode.window.showOpenDialog.mock.calls[0][0]).toMatchObject({
			title: 'Open Docs Reader for a Folder',
			openLabel: 'Open Docs Reader',
		});
	});

	it('opens a folder without a request or a question', async () => {
		vscode.workspace.fs.readDirectory.mockResolvedValueOnce([['README.md', vscode.FileType.File]]);

		await openFolder('/elsewhere/docs');

		expect(vscode.window.createWebviewPanel.mock.calls[0][1]).toBe('docs');
		expect(github.requests).toEqual([]);
		expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
	});

	it('refuses a folder another extension would have to fetch', async () => {
		await openFolder('vscode-vfs://github/acme/docs');

		expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('on this computer'));
		expect(vscode.workspace.fs.readDirectory).not.toHaveBeenCalled();
		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
	});

	it('says why a repository cannot be opened, and does not keep it', async () => {
		await openRepository('acme/missing');

		expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
			expect.stringMatching(/could not open acme\/missing: There is no public repository/),
		);
		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
		expect(saved).toEqual({});
	});

	test.each(['acme/docs/[Details](command:evil.run)', 'acme/docs/[Details]$(x)(command:evil.run)'])(
		'puts no link of the address %s in a notification',
		async (address) => {
			await openRepository(address);

			const { title } = vscode.window.withProgress.mock.calls[0][0];
			const [message] = vscode.window.showErrorMessage.mock.calls[0];
			for (const text of [title, message]) {
				expect(text).toContain('(Details)');
				expect(text).not.toMatch(/[[\]]/);
			}
		},
	);

	it('puts no link of a folder’s name in the notice about a listing cut short', async () => {
		const name = '[Details](command:evil.run)';
		github = createFakeGithub({ files: { [`${name}/a.md`]: 'x', [`${name}/b.md`]: 'x' }, limit: 1 });
		jest.spyOn(globalThis, 'fetch').mockImplementation(github.fetch);

		await openRepository(`acme/docs/${name}`);

		expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
			expect.stringMatching(/^acme\/docs@main\/\(Details\)\(command:evil\.run\): /),
		);
	});

	it('records why an opening failed, and after how long', async () => {
		jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 500 }));

		await openRepository();

		expect(log.mock.calls).toEqual([
			[expect.stringMatching(/^Opening another source failed after \d+ ms: GitHub answered .*HTTP 500/)],
		]);
	});

	it('opens nothing, saves nothing, and reports no failure when the user cancels', async () => {
		let cancel = () => {};
		const token = { onCancellationRequested: (listener: () => void) => ((cancel = listener), { dispose() {} }) };
		vscode.window.withProgress.mockImplementationOnce(
			(_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
				task({ report: jest.fn() }, token),
		);
		const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));

		const opening = openRepository();
		await settle();
		cancel();
		await opening;

		expect(vscode.window.withProgress.mock.calls[0][0]).toMatchObject({ cancellable: true });
		expect(fetch.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
		expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
		expect(log).not.toHaveBeenCalled();
		expect(saved).toEqual({});
	});

	it('opens and saves nothing when the user cancels while the last folder is read', async () => {
		let cancel = () => {};
		const token = { onCancellationRequested: (listener: () => void) => ((cancel = listener), { dispose() {} }) };
		vscode.window.withProgress.mockImplementationOnce(
			(_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
				task({ report: jest.fn() }, token),
		);
		vscode.workspace.fs.readDirectory.mockImplementationOnce(async () => {
			cancel();
			return [['README.md', vscode.FileType.File]];
		});

		await openFolder('/elsewhere/docs');

		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
		expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
		expect(saved).toEqual({});
	});

	it('opens and saves nothing when the setting is turned off meanwhile, and says why', async () => {
		const settings: Record<string, unknown> = {};
		vscode.workspace.fs.readDirectory.mockImplementationOnce(async () => {
			settings['docsReader.openOtherSources'] = false;
			return [['README.md', vscode.FileType.File]];
		});

		await withSettings(settings, () => openFolder('/elsewhere/docs'));

		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
		expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining('turned off'));
		expect(saved).toEqual({});
	});

	it('tells the user when a repository is too large to list whole', async () => {
		github = createFakeGithub({ files: FILES, limit: 1 });
		jest.spyOn(globalThis, 'fetch').mockImplementation(github.fetch);

		await openRepository();

		expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
			expect.stringMatching(/^acme\/docs@main: This repository is too large/),
		);
	});

	test.each([
		{ value: '', problem: undefined },
		{ value: 'acme/docs', problem: undefined },
		{ value: 'file:///elsewhere/docs', problem: undefined },
		{ value: 'acme', problem: expect.stringContaining('Enter owner/name') },
		{ value: 'https://gitlab.com/acme/docs', problem: expect.stringContaining('Only repositories on github.com') },
		{ value: 'file://server/share', problem: expect.stringContaining('Only a folder on this computer') },
	])('checks "$value" as it is typed', async ({ value, problem }) => {
		choose('GitHub repository');
		await readers.open();

		const [{ validateInput }] = vscode.window.showInputBox.mock.calls[0];

		expect(validateInput(value)).toEqual(problem);
	});

	it('reveals a source already open, however its address was written', async () => {
		await openRepository();
		const asked = github.requests.length;

		await openRepository('acme/docs@main');
		expect(github.requests).toHaveLength(asked);
		await openRepository('https://github.com/acme/docs/tree/main');

		expect(vscode.window.createWebviewPanel).toHaveBeenCalledTimes(1);
		expect(panelAt().reveal).toHaveBeenCalledTimes(2);
	});
});

describe('ExternalReaders recent sources', () => {
	it('keeps the last five opened, newest first, as plain names and folder addresses', async () => {
		saved.recentSources = ['a/1@main', 'a/2@main', 'acme/docs@main', 'file:///x', 'a/4@main', 'a/5@main'];

		await openRepository('https://github.com/acme/docs?token=secret');

		expect(saved.recentSources).toEqual(['acme/docs@main', 'a/1@main', 'a/2@main', 'file:///x', 'a/4@main']);
	});

	it('opens a recent repository without asking again', async () => {
		saved.recentSources = ['acme/docs@main'];
		choose('acme/docs@main');

		await readers.open();

		expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
		expect(readers.find(ROOT)).toBeDefined();
	});

	it('offers only saved entries that name a source', async () => {
		saved.recentSources = [7, '../../x', 'vscode-vfs://github/a/b', 'https://user:pass@github.com/a/b', 'a/b@main'];
		const labels = choose('nothing');

		await readers.open();

		expect(labels).toEqual([
			'$(repo) a/b@main',
			'$(repo) GitHub repository…',
			'$(folder-opened) Folder on disk…',
			'$(clear-all) Clear recent sources',
		]);
	});

	it('clears them', async () => {
		saved.recentSources = ['a/b@main'];
		choose('Clear recent sources');

		await readers.open();

		expect(saved.recentSources).toBeUndefined();
		expect(vscode.window.createWebviewPanel).not.toHaveBeenCalled();
	});
});

describe('ExternalReaders open Docs Readers', () => {
	it('forgets a source once its last tab closes', async () => {
		await openRepository();

		panelAt().dispose();

		expect(readers.find(ROOT)).toBeUndefined();
	});

	it('closes every Docs Reader when disposed', async () => {
		await openRepository();

		readers.dispose();

		expect(panelAt().dispose).toHaveBeenCalledTimes(1);
		expect(readers.find(ROOT)).toBeUndefined();
	});

	it('closes every Docs Reader when the setting is turned off', async () => {
		await openRepository();
		turnOff();

		readers.refresh(false);

		expect(panelAt().dispose).toHaveBeenCalled();
		expect(readers.find(ROOT)).toBeUndefined();
	});

	test.each([
		{ cause: 'the user refreshes', relist: true, requests: 1 },
		{ cause: 'a setting changes', relist: false, requests: 0 },
	])('asks GitHub for a repository’s files $requests more times when $cause', async ({ relist, requests }) => {
		await openRepository();
		await settle();
		const asked = github.requests.length;

		readers.refresh(relist);
		await settle();

		expect(github.requests).toHaveLength(asked + requests);
	});

	test.each([
		{ change: 'shows a folder left out', settings: { showHiddenFiles: true }, asksAgain: true },
		{ change: 'shows no more folders', settings: { directorySort: 'files-last' }, asksAgain: false },
	])(
		'asks for the files of a repository listed by folder again only when a setting $change',
		async ({ settings, asksAgain }) => {
			github = createFakeGithub({ files: { ...FILES, '.github/notes.md': '# Notes' }, limit: 1 });
			jest.spyOn(globalThis, 'fetch').mockImplementation(github.fetch);
			await openRepository();
			panelAt().receive({ type: 'ready' });
			await settle();
			const asked = github.requests.length;

			await withSettings(settings, async () => {
				readers.refresh(false);
				await settle();
			});

			expect(github.requests.length > asked).toBe(asksAgain);
			expect(JSON.stringify(sent(panelAt(), 'tree')).includes('.github')).toBe(asksAgain);
		},
	);

	it('shows a saved page of an open folder again', async () => {
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-'));
		try {
			fs.writeFileSync(path.join(folder, 'README.md'), '# Before');
			const page = createMockUri(path.join(folder, 'README.md'));
			await openFolder(folder);
			panelAt().receive({ type: 'navigate', uri: page.toString() });
			await settle();

			fs.writeFileSync(page.fsPath, '# After');
			await readers.handleSave(page);

			expect(sent(panelAt(), 'page').map((message) => message.page.content)).toEqual(['# Before', '# After']);
		} finally {
			fs.rmSync(folder, { recursive: true });
		}
	});

	it('sends GitHub only GET requests to its two hosts, with no credential, however the Docs Reader is used', async () => {
		github = createFakeGithub({ files: { ...FILES, 'docs/a.png': 'png' } });
		jest.spyOn(globalThis, 'fetch').mockImplementation(github.fetch);
		await openRepository();
		panelAt().receive({ type: 'ready' });
		panelAt().receive({ type: 'navigate', uri: `${ROOT}/docs/guide.md` });
		await settle();
		panelAt().receive({ type: 'loadMedia', uri: `${ROOT}/docs/guide.md`, sources: ['a.png'] });
		await settle();
		panelAt().receive({ type: 'search', query: 'guide' });
		await settle();

		expect(github.requests.map(({ address }) => address)).toContain(
			'https://raw.githubusercontent.com/acme/docs/main/docs/a.png',
		);
		for (const { address, init } of github.requests) {
			expect(address).toMatch(/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//);
			expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
			expect(init.headers).toBeUndefined();
			expect(init.body).toBeUndefined();
		}
	});
});
