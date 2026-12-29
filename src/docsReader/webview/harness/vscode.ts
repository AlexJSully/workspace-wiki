/**
 * Stands in for the `vscode` module, which exists only inside VS Code, so the harness can run the
 * extension's own Docs Reader host in a browser page.
 */
import type { ViewToHost } from '@docsReader/protocol';
import type * as vscode from 'vscode';
import { URI, Utils } from 'vscode-uri';
import { contributes } from '../../../../package.json';
import type { VsCodeApi } from '../bridge';

/** The settings the extension declares, by their full name. */
const DECLARED: Record<string, { default?: unknown }> = contributes.configuration.properties;

/** Builds URIs with the package VS Code publishes its own implementation in. */
export const Uri = { file: URI.file, parse: URI.parse, joinPath: Utils.joinPath } as unknown as typeof vscode.Uri;

/** The kinds of file a folder listing names. */
export const FileType = { Unknown: 0, File: 1, Directory: 2, SymbolicLink: 64 };

/** Where a setting is written. */
export const ConfigurationTarget = { Workspace: 2 };

/** Where an editor tab opens. */
export const ViewColumn = { Active: -1 };

/** A glob limited to one folder. */
export class RelativePattern {
	/** The folder the glob starts from. */
	readonly baseUri: vscode.Uri;

	/**
	 * @param base The folder
	 * @param pattern The glob
	 */
	constructor(
		base: vscode.Uri,
		readonly pattern: string,
	) {
		this.baseUri = base;
	}
}

/** Hands events to whoever listens for them. */
export class EventEmitter<T> {
	private readonly listeners = new Set<(event: T) => void>();

	/** Listens for the event; the object returned stops listening. */
	readonly event = (listener: (event: T) => void) => {
		this.listeners.add(listener);
		return { dispose: () => this.listeners.delete(listener) };
	};

	/** Sends an event to every listener. */
	fire(event: T): void {
		this.listeners.forEach((listener) => listener(event));
	}
}

/** The user's settings, which `harness.ts` fills in; any other setting has the default the extension declares. */
export const settings: Record<string, unknown> = {};

/** The open workspace; `harness.ts` adds its files. */
export const workspace = {
	name: 'Atlas',
	isTrusted: true,
	getConfiguration: (section: string) => ({
		get: (key: string) => settings[key] ?? DECLARED[`${section}.${key}`]?.default,
		inspect: (key: string) => ({ globalValue: settings[key] }),
	}),
};

/** An editor tab holding a webview. The harness page is the webview of the first one opened. */
export class HarnessPanel {
	/** Every message the page has posted, oldest first. */
	readonly posted: ViewToHost[] = [];
	private readonly received = new EventEmitter<unknown>();
	private state: unknown;

	/**
	 * @param title The tab's title
	 * @param visible Whether the harness page is its webview
	 */
	constructor(
		public title: string,
		readonly visible: boolean,
	) {}

	/** The object `acquireVsCodeApi()` returns in the webview. */
	readonly api: VsCodeApi = {
		postMessage: (message) => {
			this.posted.push(message as ViewToHost);
			this.received.fire(message);
		},
		getState: () => this.state,
		setState: (state) => {
			this.state = state;
		},
	};

	/** The host's side of the webview. */
	readonly webview = {
		html: '',
		cspSource: location.origin,
		asWebviewUri: (uri: vscode.Uri) =>
			URI.parse(location.origin).with({ path: uri.path.replace(/^\/workspace-root/, '/fixtures') }),
		onDidReceiveMessage: this.received.event,
		postMessage: async (message: unknown) => {
			if (this.visible) {
				globalThis.postMessage(message, location.origin);
			}
			return this.visible;
		},
	};

	/** Does nothing, since the page shows one tab. */
	reveal(): void {}

	/** Accepts a listener for the tab closing, which does not happen in the harness. */
	onDidDispose() {
		return { dispose: () => {} };
	}
}

/** The tabs the extension has opened, oldest first. */
export const panels: HarnessPanel[] = [];

/** VS Code's own window: the tabs, and the messages shown to the user. */
const editorWindow = {
	createWebviewPanel: (_viewType: string, title: string) => {
		const panel = new HarnessPanel(title, panels.length === 0);
		panels.push(panel);
		return panel;
	},
	/** Fails the running spec, since no fixture makes the extension report a failure. */
	showErrorMessage: async (message: string): Promise<never> => {
		throw new Error(message);
	},
	/** Leaves the question of opening a link unanswered, as closing the dialog does. */
	showWarningMessage: async () => undefined,
};
export { editorWindow as window };

/** The commands of VS Code, none of which the harness has. */
export const commands = {
	executeCommand: async () => undefined,
	getCommands: async (): Promise<string[]> => [],
};

/** The desktop, where the harness opens nothing. */
export const env = { openExternal: async () => true };

/** The other extensions installed: none. */
export const extensions = { all: [] };
