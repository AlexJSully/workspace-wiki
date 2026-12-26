import type { TreeNode } from '@types';
import { mapConcurrently } from '@utils';
import type * as vscode from 'vscode';
import { loadPageContent } from './pageContent';
import type { SearchResult } from './protocol';
import { type SearchDoc, lowerCaseOf, searchDocs, toPlainText } from './searchDocs';

/** The text of every wiki document, read once and kept until the file list changes. */
export class SearchIndex {
	/** The index of the current documents, built or being built. */
	private docs: Promise<Map<string, SearchDoc>> | undefined;
	/** Whether the index is built, so a search answers at once. */
	ready = false;

	/** @param readFile Reads a file's bytes; `workspace.fs.readFile` in the extension */
	constructor(private readonly readFile: (uri: vscode.Uri) => Thenable<Uint8Array>) {}

	/**
	 * Replaces the documents to index, dropping any text already read, and reads them.
	 *
	 * @param files The wiki's file nodes
	 */
	async setFiles(files: TreeNode[]): Promise<void> {
		this.ready = false;
		const docs = this.readAll(files);
		this.docs = docs;
		await docs;
		// A later call may have replaced these documents while they were read.
		this.ready ||= this.docs === docs;
	}

	/**
	 * Re-reads one indexed document after it was saved. When the index is still being built, this waits for
	 * the build and then reads the document again, so the saved text is what the index keeps.
	 *
	 * @param node The saved document
	 */
	async update(node: TreeNode): Promise<void> {
		const docs = await this.docs;
		const uri = node.uri.toString();
		if (docs?.has(uri)) {
			docs.set(uri, await this.readDoc(node));
		}
	}

	/**
	 * Searches the documents, once they are read.
	 *
	 * @param query The user's query
	 * @returns Ranked results
	 */
	async search(query: string): Promise<SearchResult[]> {
		const docs = await this.docs;
		return searchDocs([...(docs?.values() ?? [])], query);
	}

	private async readAll(files: TreeNode[]): Promise<Map<string, SearchDoc>> {
		const docs = await mapConcurrently(files, (node) => this.readDoc(node));
		return new Map(docs.map((doc) => [doc.uri, doc]));
	}

	private async readDoc(node: TreeNode): Promise<SearchDoc> {
		const doc: SearchDoc = { uri: node.uri.toString(), title: node.title, path: node.path, text: '' };
		try {
			// The whole file, not the first megabyte a page renders: a term near the end must still match.
			const page = await loadPageContent(node.uri, this.readFile, { maxBytes: Infinity });
			const raw = page.content ?? '';
			doc.text = page.kind === 'markdown' || page.kind === 'html' ? toPlainText(raw) : raw;
		} catch {
			// An unreadable file stays findable by title and path.
		}
		return { ...doc, lower: lowerCaseOf(doc) };
	}
}
