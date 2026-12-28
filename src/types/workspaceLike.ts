import * as vscode from 'vscode';

/** What a source opened beside the workspace is. Its content is not the user's own, so it is trusted less. */
export interface ExternalSourceInfo {
	/** The name the Docs Reader shows, such as `owner/name@ref`. */
	name: string;
	/** Whether it is a GitHub repository, whose files are read over the network, rather than a folder. */
	repository: boolean;
	/** What a link starting with `/` is relative to, when only a folder of a repository is shown. */
	linkRoot?: vscode.Uri;
}

/** The part of `vscode.WorkspaceConfiguration` that settings are read through. */
export interface SettingsReader {
	/** Returns a setting's value in effect. */
	get: (key: string) => any;
	/** Returns the value each scope gives a setting; `globalValue` is the user's own. */
	inspect?: (key: string) => { globalValue?: unknown } | undefined;
}

/**
 * The workspace API the scanner depends on, narrowed to what it uses.
 *
 * Routing file reads and searches through this seam keeps the scanner free of Node built-ins, which
 * do not resolve in the Web Worker extension host, and lets tests drive it without the `vscode`
 * module. URI and glob construction still uses the `vscode` namespace directly, since
 * `vscode.Uri` and `vscode.RelativePattern` are values rather than injectable behaviour.
 */
export interface WorkspaceLike {
	/** Searches the workspace for files matching a glob, minus anything the exclude pattern matches. */
	findFiles: (
		pattern: vscode.GlobPattern,
		exclude?: vscode.GlobPattern | null,
		maxResults?: number,
	) => Thenable<vscode.Uri[]>;
	/** Reads extension settings. Absent when a caller supplies no configuration, leaving defaults in force. */
	getConfiguration?: (section: string) => SettingsReader;
	/** The open workspace roots, used to scope `.gitignore` rules and to measure search depth. */
	workspaceFolders: readonly { uri: vscode.Uri }[] | undefined;
	/** Converts a URI to a path relative to whichever workspace folder contains it. */
	asRelativePath: (pathOrUri: vscode.Uri | string, includeWorkspaceFolder?: boolean) => string;
	/** Reads file contents and lists folders. The scanner's only route to the file system. */
	fs: {
		readFile: (uri: vscode.Uri) => Thenable<Uint8Array>;
		readDirectory: (uri: vscode.Uri) => Thenable<[string, vscode.FileType][]>;
	};
	/** Set when this is a repository or folder opened beside the workspace; absent for the workspace itself. */
	external?: ExternalSourceInfo;
}
