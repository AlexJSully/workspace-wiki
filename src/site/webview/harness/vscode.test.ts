import { contributes } from '../../../../package.json';
import * as vscode from './vscode';

const { createWebviewPanel, showErrorMessage } = vscode.window;

afterEach(() => {
	vscode.panels.length = 0;
	delete vscode.settings['site.theme'];
});

describe('workspace.getConfiguration', () => {
	const theme = () => vscode.workspace.getConfiguration('workspaceWiki').get('site.theme');

	it('gives the default the extension declares until the setting is changed', () => {
		expect(theme()).toBe(contributes.configuration.properties['workspaceWiki.site.theme'].default);

		vscode.settings['site.theme'] = 'paper';

		expect(theme()).toBe('paper');
	});
});

describe('window.createWebviewPanel', () => {
	it('hands what the page posts to the extension, and records it', () => {
		const panel = createWebviewPanel('site', 'Atlas');
		const received: unknown[] = [];
		const listener = panel.webview.onDidReceiveMessage((message) => received.push(message));

		panel.api.postMessage({ type: 'ready' });
		listener.dispose();
		panel.api.postMessage({ type: 'landing' });

		expect(received).toEqual([{ type: 'ready' }]);
		expect(panel.posted).toEqual([{ type: 'ready' }, { type: 'landing' }]);
	});

	it('delivers messages to the page from the first tab alone', async () => {
		const [first, second] = [createWebviewPanel('site', 'First'), createWebviewPanel('site', 'Second')];
		const arrived = new Promise((resolve) => {
			window.addEventListener('message', ({ data }) => resolve(data), { once: true });
		});

		expect(await second.webview.postMessage('from the second')).toBe(false);
		expect(await first.webview.postMessage('from the first')).toBe(true);

		expect(await arrived).toBe('from the first');
	});

	it('serves the files of the workspace from the harness', () => {
		const { webview } = createWebviewPanel('site', 'Atlas');

		const served = webview.asWebviewUri(vscode.Uri.parse('file:///workspace-root/docs/a.svg'));

		expect(served.toString()).toBe(`${location.origin}/fixtures/docs/a.svg`);
	});
});

describe('window.showErrorMessage', () => {
	it('rejects, so the failure reaches the page uncaught', async () => {
		await expect(showErrorMessage('It broke.')).rejects.toThrow('It broke.');
	});
});
