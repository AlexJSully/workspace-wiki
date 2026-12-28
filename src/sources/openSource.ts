import { DocsReaderManager } from '@docsReader/readerPanel';
import { showFailure } from '@docsReader/readerTab';
import { WikiTreeSource } from '@tree/wikiTreeSource';
import { canOpenOtherSources, getFileName, withoutLinks } from '@utils';
import * as vscode from 'vscode';
import { NOT_ON_DISK, isDiskFolder, openFolder } from './folderSource';
import { TURNED_OFF } from './githubRequest';
import { openRepository } from './githubSource';
import { type ListedWorkspace, type OpenProgress, createListedWorkspace } from './listedWorkspace';
import { type RepositorySpec, formatRepository, parseRepository } from './repositorySpec';

/** Command that asks for a repository or folder and opens the Docs Reader for it. */
export const OPEN_SOURCE_COMMAND = 'workspace-wiki.openSource';

/** Where the recent sources are kept, on this machine only. */
const RECENTS_KEY = 'recentSources';
/** Recent sources kept. */
const MAX_RECENTS = 5;

/** What the user asked to open: a repository, or a folder's URI. */
type Target = RepositorySpec | vscode.Uri;

/** An entry of the first list the command shows. */
interface Choice extends vscode.QuickPickItem {
	/** Finds what to open; undefined when the user cancels or there is nothing to open. */
	choose(): Promise<Target | undefined>;
}

/**
 * Reports whether a target is a folder rather than a repository.
 *
 * @param target The target
 * @returns `true` for a folder's URI
 */
function isFolder(target: Target): target is vscode.Uri {
	return 'scheme' in target;
}

/**
 * Reads what a user typed, or a saved recent source.
 *
 * @param text A repository in any form {@link parseRepository} reads, or a folder's `file:` or
 * `vscode-remote:` address
 * @returns What it names
 * @throws When it names neither; the message is for the user
 */
function parseTarget(text: string): Target {
	if (!/^(file|vscode-remote):/i.test(text.trim())) {
		return parseRepository(text);
	}
	const folder = vscode.Uri.parse(text.trim(), true).with({ query: '', fragment: '' });
	if (!isDiskFolder(folder)) {
		throw new Error(NOT_ON_DISK);
	}
	return folder;
}

/**
 * Says what is wrong with an address, for the input box.
 *
 * @param text The text typed so far
 * @returns The problem, or undefined when it can be opened
 */
function findProblem(text: string): string | undefined {
	try {
		parseTarget(text);
		return undefined;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

/**
 * Asks for an address.
 *
 * @returns What it names, or undefined when the user cancels
 */
async function askForAddress(): Promise<Target | undefined> {
	const text = await vscode.window.showInputBox({
		title: 'Open Docs Reader for a Repository',
		prompt: 'A public GitHub repository: owner/name, owner/name@branch, owner/name/folder, or its address.',
		placeHolder: 'owner/name',
		ignoreFocusOut: true,
		validateInput: (value) => (value.trim() ? findProblem(value) : undefined),
	});
	return text?.trim() ? parseTarget(text) : undefined;
}

/**
 * Asks for a folder.
 *
 * @returns Its URI, or undefined when the user cancels
 */
async function askForFolder(): Promise<Target | undefined> {
	const chosen = await vscode.window.showOpenDialog({
		title: 'Open Docs Reader for a Folder',
		openLabel: 'Open Docs Reader',
		canSelectFiles: false,
		canSelectFolders: true,
		canSelectMany: false,
	});
	return chosen?.[0];
}

/**
 * Asks before GitHub is contacted about a repository for the first time.
 *
 * @param spec The repository
 * @returns `true` only when the user agreed
 */
async function confirmRepository(spec: RepositorySpec): Promise<boolean> {
	const open = 'Open';
	const choice = await vscode.window.showWarningMessage(
		`Read ${formatRepository(spec)} from GitHub?`,
		{
			modal: true,
			detail: 'GitHub receives your IP address and a request for the file list, for each page and image you load, and for the pages a search reads. No account or token is used, and no file is saved to disk. The pages are written by someone else, so open only a repository you trust.',
		},
		open,
	);
	return choice === open;
}

/** The Docs Readers open for repositories and folders other than the workspace, each with its own manager. */
export class ExternalReaders implements vscode.Disposable {
	/** The open Docs Readers by the URI of their root. */
	private readonly readers = new Map<string, { workspace: ListedWorkspace; manager: DocsReaderManager }>();

	/**
	 * @param context The extension's context, which keeps the recent sources
	 * @param log Receives how long each phase of a load took
	 */
	constructor(
		private readonly context: Pick<vscode.ExtensionContext, 'extensionUri' | 'globalState'>,
		private readonly log?: (message: string) => void,
	) {}

	/**
	 * Finds the manager of an open source.
	 *
	 * @param id The URI of its root
	 * @returns The manager, or undefined when that source is not open
	 */
	find(id: string): DocsReaderManager | undefined {
		return this.readers.get(id)?.manager;
	}

	/** Asks the user for a repository or folder and opens the Docs Reader for it. */
	async open(): Promise<void> {
		if (!canOpenOtherSources()) {
			void vscode.window.showInformationMessage(
				'Opening the Docs Reader for other repositories and folders is turned off by the “Workspace Wiki › Docs Reader: Open Other Sources” setting.',
			);
			return;
		}
		const choice = await vscode.window.showQuickPick(this.listChoices(), {
			title: 'Open Docs Reader for a Repository or Folder',
			placeHolder: 'Choose what to open',
		});
		const target = await choice?.choose();
		if (target) {
			await this.openTarget(target);
		}
	}

	/**
	 * Loads every open Docs Reader again, or closes them all when the setting that allows them is off.
	 *
	 * @param relistRepositories Whether to ask GitHub for the files of every repository again, rather than
	 * only of those whose listing left out a folder the settings now show; folders always are listed again
	 */
	refresh(relistRepositories: boolean): void {
		if (!canOpenOtherSources()) {
			this.dispose();
			return;
		}
		for (const { workspace, manager } of this.readers.values()) {
			if (relistRepositories || !workspace.external.repository) {
				workspace.relist();
			} else {
				workspace.relistIfOutdated();
			}
			manager.refresh();
		}
	}

	/**
	 * Keeps the open Docs Readers current after a document is saved.
	 *
	 * @param uri The saved document
	 */
	async handleSave(uri: vscode.Uri): Promise<void> {
		await Promise.all([...this.readers.values()].map(({ manager }) => manager.handleSave(uri)));
	}

	/** Closes every Docs Reader. */
	dispose(): void {
		[...this.readers.keys()].forEach((id) => this.close(id));
	}

	private listChoices(): Choice[] {
		const recents = this.recents.map(({ text, target }): Choice => {
			const folder = isFolder(target);
			return {
				label: folder ? `$(folder) ${getFileName(target.path) || target.path}` : `$(repo) ${text}`,
				description: folder ? target.path : 'GitHub',
				choose: async () => target,
			};
		});
		return [
			...recents,
			{
				label: '$(repo) GitHub repository…',
				description: 'Public repositories, without signing in',
				choose: async () => {
					const target = await askForAddress();
					return target && (isFolder(target) || (await confirmRepository(target))) ? target : undefined;
				},
			},
			{
				label: '$(folder-opened) Folder on disk…',
				description: 'Any folder, without opening it as a workspace',
				choose: askForFolder,
			},
			...(recents.length > 0
				? [
						{
							label: '$(clear-all) Clear recent sources',
							choose: async () => {
								await this.context.globalState.update(RECENTS_KEY, undefined);
								return undefined;
							},
						},
					]
				: []),
		];
	}

	private async openTarget(target: Target): Promise<void> {
		const label = isFolder(target) ? getFileName(target.path) || target.path : formatRepository(target);
		const opened = [...this.readers.values()].find(({ workspace: { external } }) =>
			isFolder(target)
				? external.root.toString() === target.toString()
				: external.repository && external.name === label,
		);
		if (opened) {
			opened.manager.open();
			return;
		}

		const cancel = new AbortController();
		const started = performance.now();
		try {
			const { source, listing } = await vscode.window.withProgress(
				{
					location: vscode.ProgressLocation.Notification,
					title: withoutLinks(`Opening ${label}`),
					cancellable: true,
				},
				(notification, token) => {
					token.onCancellationRequested(() => cancel.abort());
					const progress: OpenProgress = {
						signal: cancel.signal,
						report: (message) => notification.report({ message }),
					};
					return isFolder(target) ? openFolder(target, progress) : openRepository(target, progress);
				},
			);
			// Either may have happened during the last read, which nothing after it checked.
			cancel.signal.throwIfAborted();
			if (!canOpenOtherSources()) {
				throw new Error(TURNED_OFF);
			}
			this.log?.(`Listed ${listing.files.size} files in ${Math.round(performance.now() - started)} ms.`);
			this.show(createListedWorkspace(source, listing));
			if (listing.notice) {
				void vscode.window.showInformationMessage(withoutLinks(`${source.name}: ${listing.notice}`));
			}
			await this.remember(source.repository ? source.name : source.root.toString());
		} catch (error) {
			if (cancel.signal.aborted) {
				return;
			}
			const reason = error instanceof Error ? error.message : String(error);
			this.log?.(`Opening another source failed after ${Math.round(performance.now() - started)} ms: ${reason}`);
			showFailure(`open ${label}`, error);
		}
	}

	/** Opens the Docs Reader for a listed source, or reveals the one a differently written address already opened. */
	private show(workspace: ListedWorkspace): void {
		const id = workspace.external.root.toString();
		let manager = this.find(id);
		if (!manager) {
			const source = new WikiTreeSource(workspace, this.log);
			manager = new DocsReaderManager(this.context.extensionUri, workspace, source, this.log);
			manager.onEmpty = () => this.close(id);
			this.readers.set(id, { workspace, manager });
		}
		manager.open();
	}

	/** Forgets a Docs Reader and everything read for it. Closing its tabs calls this again, when it is already gone. */
	private close(id: string): void {
		const manager = this.find(id);
		this.readers.delete(id);
		manager?.dispose();
	}

	/** The recent sources, newest first, leaving out any saved entry that does not name one. */
	private get recents(): { text: string; target: Target }[] {
		const saved = this.context.globalState.get<unknown>(RECENTS_KEY);
		return (Array.isArray(saved) ? saved : [])
			.filter((text): text is string => typeof text === 'string' && findProblem(text) === undefined)
			.slice(0, MAX_RECENTS)
			.map((text) => ({ text, target: parseTarget(text) }));
	}

	private async remember(text: string): Promise<void> {
		const others = this.recents.map((recent) => recent.text).filter((recent) => recent !== text);
		await this.context.globalState.update(RECENTS_KEY, [text, ...others].slice(0, MAX_RECENTS));
	}
}
