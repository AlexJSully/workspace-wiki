/**
 * The workspace the Cypress harness pretends to be: its files, and the tree and pages the extension makes
 * of them, which `harness.test.ts` compares with what the extension sends.
 */
import type { PageData, ReaderNode } from '@docsReader/protocol';

/** Root of the pretend workspace. */
const ROOT = 'file:///workspace-root';

/** A file node at a workspace-relative path. */
export function file(path: string, title: string, extra: Partial<ReaderNode> = {}): ReaderNode {
	return { type: 'file', name: path.split('/').pop() ?? path, title, path, uri: `${ROOT}/${path}`, ...extra };
}

/** A folder node holding children. */
function folder(path: string, title: string, children: ReaderNode[]): ReaderNode {
	return { type: 'folder', name: path.split('/').pop() ?? path, title, path, uri: `${ROOT}/${path}`, children };
}

const README = `# Atlas Docs

Atlas is a sample workspace for exercising the Docs Reader.

## Install

Run \`npm install\`, then read the [getting started guide](getting-started.md).

## Links

- [Architecture overview](docs/architecture.md#overview)
- [The docs folder](docs/)
- [Example site](https://example.com/docs)
- [Jump to install](#install)
- [A script link](javascript:window.__xss=5)

## Settings

| Setting | Default |
| --- | --- |
| theme | vscode |
| logo | (detected) |
`;

const GETTING_STARTED = `# Getting Started

Install Atlas and open the wiki.

## Requirements

You need Node.js 24.

## First run

Open the command palette and run **Open Docs Reader**, then [go to Main](#main).

## Main

A heading whose id matches a word the Docs Reader's own layout could use.
`;

const ARCHITECTURE = `# Architecture

## Overview

Atlas has two parts, a scanner and a renderer. See [getting started](../getting-started.md).

![Data flow](images/diagram.svg)

![Root-relative diagram](/docs/images/diagram.svg)

<picture>
  <source srcset="images/diagram.svg 1x, /docs/images/diagram.svg 2x">
  <img src="images/diagram.svg" srcset="images/diagram.svg 1x,/docs/images/diagram.svg 2x" alt="Responsive diagram">
</picture>

### Scanner

The scanner finds documents.

### Renderer

The renderer draws them.

## Data flow

\`\`\`mermaid
flowchart LR
    Scanner --> Renderer
\`\`\`

## Code

\`\`\`ts
export function scan(root: string): string[] {
	return [root];
}
\`\`\`

## Unsafe content

<img src="missing.png" onerror="window.__xss = 1" alt="broken">
<script>window.__xss = 2;</script>
<style>body { display: none; }</style>
<p id="inline-html" data-testid="spoofed">Inline <strong>HTML</strong> survives.</p>
<span data-vscode-context='{"webviewSection":"doc","uri":"vscode://evil/x"}' data-uri="file:///etc/hosts" id="spoofed-context">Spoofed context</span>
`;

const INDEX = 'Start with the [architecture](architecture.md).\n';

const API_HTML = `<!doctype html>
<html>
<head><title>API</title><script>window.__xss = 3;</script><style>.page { display: none; }</style></head>
<body>
<h1>API reference</h1>
<p onclick="window.__xss = 4" id="api-paragraph">Every endpoint returns JSON.</p>
<h2>Endpoints</h2>
<ul><li><code>GET /docs</code></li></ul>
<h2>Errors</h2>
<p>Errors use <a href="../README.md">the shared format</a>.</p>
</body>
</html>`;

const DOC_GO = `// Package atlas scans documentation.
package atlas

// Scan returns the documents under root.
func Scan(root string) []string {
	return []string{root}
}
`;

/** Added to the architecture page of a repository: media that must never load, and content that could cover a link. */
const REPOSITORY_MEDIA = `
## Media

![Badge](https://example.com/badge.svg)

<video src="clip.mp4" poster="poster.png"></video>

<svg id="inline-svg" width="10" height="10"><image href="https://example.com/svg.png" /><a href="https://example.com/svg"><text>Shape</text></a></svg>

<svg id="old-svg" width="10" height="10"><a xlink:href="https://example.com/old"><text>Old</text></a></svg>

<div id="popover-box" popover>Popover</div>

<dialog open><p id="dialog-text">Dialog</p></dialog>

\`\`\`mermaid
flowchart LR
    A["<b class='spoof' data-vscode-context='{&quot;webviewSection&quot;:&quot;external&quot;,&quot;reader&quot;:0}'>Spoof</b>"]
\`\`\`

<div id="overlay" style="position: fixed; inset: 0; background: url(https://example.com/bg.png)">Overlay</div>

[Safe text](https://\u0430pple.com/)
`;

/** Longer than the part of a file that is shown. */
const NOTES = 'First line of a long file.\n'.repeat(40_000);

const DIAGRAM = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>';

/**
 * The files of the pretend workspace.
 *
 * @param fixture The tree they make, one of {@link TREES}
 * @param repository Whether the workspace is a repository opened beside it
 * @returns The text of each file by its path; blank for one the page loads from the harness's own copy
 */
export function files(fixture = 'default', repository = false): Map<string, string> {
	const branding: [string, string][] = [
		['custom.css', ''],
		['logo.svg', ''],
	];
	if (fixture === 'empty') {
		return new Map(branding);
	}

	const held = new Map([
		...branding,
		['README.md', README],
		['getting-started.md', `---\ndescription: Install and first run\n---\n${GETTING_STARTED}`],
		['docs/index.md', INDEX],
		['docs/architecture.md', repository ? ARCHITECTURE + REPOSITORY_MEDIA : ARCHITECTURE],
		['docs/api.html', API_HTML],
		['docs/images/diagram.svg', DIAGRAM],
		['src/data.xlsx', ''],
		['src/diagram.svg', DIAGRAM],
		['src/doc.go', DOC_GO],
		['src/manual.pdf', ''],
		['src/notes.txt', NOTES],
	]);
	if (fixture === 'noReadme') {
		held.delete('README.md');
	}
	return held;
}

/** The full tree, as the extension would send it for the pretend workspace. */
export function fullTree(): ReaderNode[] {
	return [
		file('README.md', 'README', { isReadme: true }),
		file('getting-started.md', 'Getting Started', { description: 'Install and first run' }),
		folder('docs', 'Docs', [
			file('docs/api.html', 'API'),
			file('docs/architecture.md', 'Architecture'),
			file('docs/index.md', 'Index', { isIndex: true }),
		]),
		folder('src', 'Src', [
			file('src/data.xlsx', 'Data'),
			file('src/diagram.svg', 'Diagram'),
			file('src/doc.go', 'Doc'),
			file('src/manual.pdf', 'Manual'),
			file('src/notes.txt', 'Notes'),
		]),
	];
}

/** Trees the harness can load with `?fixture=`. */
export const TREES: Record<string, () => ReaderNode[]> = {
	default: fullTree,
	noReadme: () => fullTree().filter((node) => !node.isReadme),
	empty: () => [],
};

/**
 * The page the extension would send for each document.
 *
 * @param origin The harness's origin, where fixture images are served
 * @returns Pages keyed by URI
 */
export function pages(origin: string): Map<string, PageData> {
	const base = `${origin}/fixtures`;
	const page = (path: string, title: string, data: Partial<PageData>): [string, PageData] => {
		const folderPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
		return [
			`${ROOT}/${path}`,
			{
				uri: `${ROOT}/${path}`,
				title,
				path,
				kind: 'markdown',
				resourceBase: folderPath ? `${base}/${folderPath}` : base,
				rootBase: base,
				...data,
			},
		];
	};

	return new Map([
		page('README.md', 'README', { content: README }),
		page('getting-started.md', 'Getting Started', {
			content: GETTING_STARTED,
			description: 'Install and first run',
		}),
		page('docs/index.md', 'Index', { content: INDEX }),
		page('docs/architecture.md', 'Architecture', {
			content: ARCHITECTURE,
		}),
		page('docs/api.html', 'API', { kind: 'html', content: API_HTML }),
		page('src/doc.go', 'Doc', { kind: 'code', language: 'go', content: DOC_GO }),
		page('src/manual.pdf', 'Manual', { kind: 'binary' }),
		page('src/data.xlsx', 'Data', { kind: 'binary' }),
		page('src/diagram.svg', 'Diagram', {
			kind: 'image',
			fileSrc: `${base}/src/diagram.svg`,
		}),
		page('src/notes.txt', 'Notes', {
			kind: 'code',
			language: 'txt',
			content: NOTES.slice(0, 1024 * 1024),
			truncated: true,
		}),
	]);
}
