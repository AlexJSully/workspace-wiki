import { READER_VIEW_TYPE } from '@docsReader/protocol';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** A command as a menu entry names it, and when the entry shows. */
interface MenuEntry {
	command: string;
	when?: string;
}

/** The parts of `package.json` these tests read. */
interface Manifest {
	capabilities: {
		untrustedWorkspaces: {
			supported: boolean | 'limited';
			description?: string;
			restrictedConfigurations?: string[];
		};
	};
	contributes: {
		commands: { command: string; title: string }[];
		menus: Record<string, MenuEntry[]>;
		views: Record<string, { id: string }[]>;
		configuration: { properties: Record<string, { scope?: string }> };
	};
}

describe('package.json', () => {
	const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
	const { supported, description, restrictedConfigurations } = manifest.capabilities.untrustedWorkspaces;

	// VS Code reads `restrictedConfigurations` only when support is `limited`, and then needs a description.
	it('declares limited support for untrusted workspaces, and says why', () => {
		expect(supported).toBe('limited');
		expect(description).toBeTruthy();
	});

	it('withholds the stylesheets an untrusted workspace names', () => {
		expect(restrictedConfigurations).toContain('workspaceWiki.docsReader.customCss');
	});

	// VS Code reports a dev container's settings as the user's own, except for `application` settings.
	it('lets no workspace or dev container set the commands a click runs', () => {
		expect(manifest.contributes.configuration.properties['workspaceWiki.openWith'].scope).toBe('application');
	});

	// VS Code ignores an id that names no setting, so a misspelled or renamed one restricts nothing.
	it('restricts only settings it declares', () => {
		const declared = Object.keys(manifest.contributes.configuration.properties);

		expect(declared).toEqual(expect.arrayContaining(restrictedConfigurations ?? []));
	});

	it.each([
		{ command: 'workspace-wiki.openDocsReader', title: 'Open Docs Reader' },
		{ command: 'workspace-wiki.openInDocsReader', title: 'Open in Docs Reader' },
		{ command: 'workspace-wiki.openSource', title: 'Open Docs Reader for a Repository or Folder…' },
	])('titles $command "$title"', ({ command, title }) => {
		expect(manifest.contributes.commands).toContainEqual(expect.objectContaining({ command, title }));
	});

	it('declares the Docs Reader settings', () => {
		const declared = Object.keys(manifest.contributes.configuration.properties);

		expect(declared.filter((key) => key.startsWith('workspaceWiki.docsReader.')).sort()).toEqual([
			'workspaceWiki.docsReader.customCss',
			'workspaceWiki.docsReader.logo',
			'workspaceWiki.docsReader.openOtherSources',
			'workspaceWiki.docsReader.searchShortcut',
			'workspaceWiki.docsReader.theme',
		]);
	});

	it('does not use the Wiki Site name', () => {
		expect(JSON.stringify(manifest)).not.toMatch(
			/Wiki Site|workspaceWiki\.site|workspace-wiki\.(site|open(In)?Site)/i,
		);
	});

	// VS Code hides a menu entry whose command, view, or setting does not exist, and reports nothing.
	it('names only commands, views, webviews, and settings that exist in its menus', () => {
		const { commands, menus, views, configuration } = manifest.contributes;
		const entries = Object.values(menus).flat();
		const named = (pattern: RegExp) =>
			entries.flatMap(({ when = '' }) => [...when.matchAll(pattern)].map(([, name]) => name));

		const declared = commands.map(({ command }) => command);
		expect(entries.map(({ command }) => command).filter((command) => !declared.includes(command))).toEqual([]);
		const viewIds = Object.values(views).flatMap((group) => group.map(({ id }) => id));
		expect(viewIds).toEqual(expect.arrayContaining(named(/\bview == (\w+)/g)));
		expect(new Set(named(/webviewId == '([^']+)'/g))).toEqual(new Set([READER_VIEW_TYPE]));
		expect(Object.keys(configuration.properties)).toEqual(expect.arrayContaining(named(/config\.([\w.]+)/g)));
	});
});
