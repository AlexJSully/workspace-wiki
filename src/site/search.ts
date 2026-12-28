import type { TreeNode } from '@types';
import { mapConcurrently } from '@utils';
import type * as vscode from 'vscode';
import { loadPageContent } from './pageContent';
import type { SearchResult } from './protocol';
import { type SearchDoc, searchDocs, toPlainText } from './searchDocs';

/**
 * Starts the search entry of a document. A letter and its accent are joined into one character (NFC), as
 * {@link searchDocs} does with the query, since a file may spell them as two.
 *
 * @param node The document's node
 * @returns Its identity and labels, with no text
 */
function blankDoc(node: TreeNode): SearchDoc {
	return { uri: node.uri.toString(), title: node.title.normalize('NFC'), path: node.path.normalize('NFC'), text: '' };
}

/** The text of every wiki document, read by {@link setFiles} and kept until its next call. */
export class SearchIndex {
	/** The index of the current documents, built or being built. */
	private docs: Promise<Map<string, SearchDoc>> = Promise.resolve(new Map());
	/** Whether the index is built, so a search answers at once. */
	ready = false;
	/** Counts the calls of {@link clear}, so reads under way before one stop. */
	private clears = 0;

	/** @param readFile Reads a file's bytes; `workspace.fs.readFile` in the extension */
	constructor(private readonly readFile: (uri: vscode.Uri) => Thenable<Uint8Array>) {}

	/**
	 * Replaces the documents to index, dropping any text already read, and reads them.
	 *
	 * @param files The wiki's file nodes
	 * @param limit How many of them to read; the others are found by title and path only
	 */
	async setFiles(files: TreeNode[], limit = Infinity): Promise<void> {
		this.ready = false;
		const docs = this.readAll(files, limit);
		this.docs = docs;
		await docs;
		// A later call may have replaced these documents while they were read.
		this.ready ||= this.docs === docs;
	}

	/** Drops every document, and starts no more of the reads under way. */
	clear(): void {
		this.clears++;
		this.ready = false;
		this.docs = Promise.resolve(new Map());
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
		if (docs.has(uri)) {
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
		return searchDocs([...(await this.docs).values()], query);
	}

	/**
	 * Counts the documents whose text is not searched, because they were past the limit or could not be read.
	 *
	 * @returns How many, once the documents are read
	 */
	async countUnread(): Promise<number> {
		return [...(await this.docs).values()].filter((doc) => doc.unread).length;
	}

	private async readAll(files: TreeNode[], limit: number): Promise<Map<string, SearchDoc>> {
		const { clears } = this;
		const unread = (node: TreeNode): SearchDoc => ({ ...blankDoc(node), unread: true });
		const read = await mapConcurrently(files.slice(0, limit), async (node) =>
			this.clears === clears ? this.readDoc(node) : unread(node),
		);
		const docs = [...read, ...files.slice(limit).map(unread)];
		return new Map(docs.map((doc) => [doc.uri, doc]));
	}

	private async readDoc(node: TreeNode): Promise<SearchDoc> {
		const doc = blankDoc(node);

		try {
			// The whole file, not the first megabyte a page renders: a term near the end must still match.
			const page = await loadPageContent(node.uri, this.readFile, { maxBytes: Infinity });
			const raw = page.content ?? '';
			const text = page.kind === 'markdown' || page.kind === 'html' ? toPlainText(raw) : raw;
			doc.text = text.normalize('NFC');
		} catch {
			// An unreadable file stays findable by title and path, and the results say so.
			doc.unread = true;
		}

		return doc;
	}
}
