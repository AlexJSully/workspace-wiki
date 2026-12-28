import * as vscode from 'vscode';
import { parseSiteContext } from './messages';
import type { WikiSiteManager } from './sitePanel';

/**
 * Registers the Wiki Site's right-click menu commands, which `package.json` contributes to
 * `webview/context`. Each receives the `data-vscode-context` of the element clicked. Page commands act
 * on what {@link WikiSiteManager.resolveContextUri} accepts, a wiki page or a workspace file, and link
 * commands on an external link's `href`.
 *
 * @param workspaceSite The workspace's site manager, which resolves and opens what each command names
 * @param findExternal Finds the manager of an external source by the `site` its pages' context carries
 * @returns The command registrations, for the extension to dispose
 */
export function registerSiteCommands(
	workspaceSite: WikiSiteManager,
	findExternal: (site: string) => WikiSiteManager | undefined = () => undefined,
): vscode.Disposable[] {
	const managerOf = (context: unknown) => {
		const site = parseSiteContext(context)?.site;
		return site === undefined ? workspaceSite : findExternal(site);
	};
	const onPage = (id: string, act: (manager: WikiSiteManager, uri: vscode.Uri) => unknown) =>
		vscode.commands.registerCommand(`workspace-wiki.site.${id}`, async (context: unknown) => {
			const manager = managerOf(context);
			const uri = await manager?.resolveContextUri(context);
			if (manager && uri) {
				await act(manager, uri);
			}
		});
	const onLink = (id: string, act: (manager: WikiSiteManager, href: string) => unknown) =>
		vscode.commands.registerCommand(`workspace-wiki.site.${id}`, async (context: unknown) => {
			const manager = managerOf(context);
			const href = parseSiteContext(context)?.href;
			if (manager && href !== undefined) {
				await act(manager, href);
			}
		});

	return [
		onPage('openInNewTab', (manager, uri) => manager.open(uri, { newTab: true })),
		onPage('openToSide', (manager, uri) =>
			manager.open(uri, { newTab: true, viewColumn: vscode.ViewColumn.Beside }),
		),
		onPage('openOriginal', (manager, uri) => manager.openOriginal(uri, 'preview')),
		onPage('editSource', (manager, uri) => manager.openOriginal(uri, 'editor')),
		onPage('copyPath', (manager, uri) =>
			vscode.env.clipboard.writeText(manager.workspace.asRelativePath(uri, false)),
		),
		onLink('openLinkExternal', (manager, href) => manager.openExternal(href, false)),
		onLink('openLinkIntegrated', (manager, href) => manager.openExternal(href, true)),
		// A browser ignores line breaks and tabs in an address, but a terminal it is pasted into runs each line.
		onLink('copyLink', (_manager, href) => vscode.env.clipboard.writeText(href.replace(/[\t\n\r]/g, ''))),
	];
}
