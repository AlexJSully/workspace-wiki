import { getFileName, mapConcurrently } from '@utils';
import * as vscode from 'vscode';
import { folderFilter } from './folderFilter';
import { type ExternalSource, type Listing, MAX_FILE_BYTES, type OpenProgress } from './listedWorkspace';
import { isSafeSegment } from './repositorySpec';

/**
 * Schemes of folders on this machine's disk, or on the remote machine VS Code is connected to. Reading
 * any other could have another extension fetch it over the network.
 */
const DISK_SCHEMES = new Set(['file', 'vscode-remote']);
/** What to tell the user about a folder {@link isDiskFolder} refuses. */
export const NOT_ON_DISK =
	'Only a folder on this computer, or on the remote one VS Code is connected to, can be opened.';
/** Folders read at most. */
const MAX_FOLDERS = 5000;

/**
 * Reports whether a URI is a folder address that can be opened.
 *
 * @param uri The URI
 * @returns `false` for any scheme but {@link DISK_SCHEMES}, and for a `file` URI naming another
 * computer, which Windows would sign in to
 */
export function isDiskFolder(uri: vscode.Uri): boolean {
	return DISK_SCHEMES.has(uri.scheme) && (uri.scheme !== 'file' || !uri.authority);
}

/**
 * Lists the files of a folder, level by level. Links are skipped, since one could lead out of it.
 *
 * @param root The folder
 * @param progress How the opening is followed
 * @returns The files
 * @throws When the folder itself cannot be read
 */
async function listFolder(root: vscode.Uri, { signal, report }: OpenProgress = {}): Promise<Listing> {
	const isListed = folderFilter();
	const files = new Map<string, undefined>();
	let foldersRead = 0;
	let unreadable = 0;
	let level = [''];

	const readFolder = async (folder: string) => {
		try {
			return await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(root, folder));
		} catch (error) {
			if (folder === '') {
				throw error;
			}
			unreadable++;
			return [];
		}
	};

	while (level.length > 0 && foldersRead < MAX_FOLDERS) {
		signal?.throwIfAborted();
		const folders = level.slice(0, MAX_FOLDERS - foldersRead);
		const listed = await mapConcurrently(folders, readFolder);
		foldersRead += folders.length;
		level = level.slice(folders.length);

		for (const [index, entries] of listed.entries()) {
			const prefix = folders[index] ? `${folders[index]}/` : '';
			for (const [name, type] of entries) {
				const path = `${prefix}${name}`;
				if (!isSafeSegment(name)) {
					continue;
				}
				if (type === vscode.FileType.File) {
					files.set(path, undefined);
				} else if (type === vscode.FileType.Directory && isListed(path)) {
					level.push(path);
				}
			}
		}
		report?.(`Files found so far: ${files.size}`);
	}

	const notices = [
		level.length > 0 && `Only the first ${MAX_FOLDERS} folders were read.`,
		unreadable > 0 && `${unreadable} ${unreadable === 1 ? 'folder' : 'folders'} could not be read.`,
	].filter(Boolean);
	return { files, ...(notices.length > 0 && { notice: notices.join(' ') }) };
}

/**
 * Opens a folder as a source for the Docs Reader.
 *
 * @param folder The folder
 * @param progress How the opening is followed
 * @returns The source, and its files
 * @throws When the folder is not on disk or cannot be read
 */
export async function openFolder(
	folder: vscode.Uri,
	progress?: OpenProgress,
): Promise<{ source: ExternalSource; listing: Listing }> {
	if (!isDiskFolder(folder)) {
		throw new Error(NOT_ON_DISK);
	}
	// A page's address is parsed from text, which writes a Windows drive letter in lower case.
	const root = vscode.Uri.parse(folder.toString());
	const source: ExternalSource = {
		name: getFileName(root.path.replace(/\/$/, '')) || root.path,
		repository: false,
		root,
		list: () => listFolder(root),
		read: async (path) => {
			const uri = vscode.Uri.joinPath(root, path);
			const segments = path.split('/');
			const folders = segments.slice(1).map((_, i) => vscode.Uri.joinPath(root, ...segments.slice(0, i + 1)));
			const [{ type, size }, ...above] = await Promise.all(
				[uri, ...folders].map((place) => vscode.workspace.fs.stat(place)),
			);
			// Checked again here, since the file or a folder above it may have been replaced by a link since
			// it was listed.
			if (type !== vscode.FileType.File) {
				throw new Error('It is no longer a regular file.');
			}
			if (above.some((place) => place.type !== vscode.FileType.Directory)) {
				throw new Error('A folder above it is no longer a regular folder.');
			}
			if (size > MAX_FILE_BYTES) {
				throw new Error('It is larger than the 10 MB that is read.');
			}
			return vscode.workspace.fs.readFile(uri);
		},
	};
	return { source, listing: await listFolder(root, progress) };
}
