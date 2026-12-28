import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';

describe('the vscode stand-in', () => {
	describe('workspace.fs', () => {
		let folder: string;
		beforeEach(() => {
			folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-setup-'));
			fs.mkdirSync(path.join(folder, 'docs'));
			fs.writeFileSync(path.join(folder, 'a.md'), 'Hello');
			fs.symlinkSync(path.join(folder, 'a.md'), path.join(folder, 'link.md'));
		});
		afterEach(() => {
			fs.rmSync(folder, { recursive: true });
		});

		it('reads real files, and fails with the code VS Code uses for a missing one', async () => {
			const read = (name: string) => vscode.workspace.fs.readFile(vscode.Uri.file(path.join(folder, name)));

			expect(new TextDecoder().decode(await read('a.md'))).toBe('Hello');
			await expect(read('none.md')).rejects.toMatchObject({ code: 'FileNotFound' });
			await expect(read('docs')).rejects.toMatchObject({ code: 'EISDIR' });
		});

		it('tells files, folders, and symbolic links apart', async () => {
			const { File, Directory, SymbolicLink } = vscode.FileType;

			const listed = await vscode.workspace.fs.readDirectory(vscode.Uri.file(folder));
			expect(Object.fromEntries(listed)).toEqual({ 'a.md': File, docs: Directory, 'link.md': SymbolicLink });

			const { type, size } = await vscode.workspace.fs.stat(vscode.Uri.file(path.join(folder, 'a.md')));
			expect([type, size]).toEqual([File, 5]);
		});
	});

	it('answers a setting with the default the caller passes', () => {
		expect(vscode.workspace.getConfiguration('workspaceWiki').get('maxSearchDepth', 7)).toBe(7);
	});

	it('delivers an event until its listener is disposed', () => {
		const emitter = new vscode.EventEmitter<number>();
		const heard: number[] = [];
		const listener = emitter.event((value) => heard.push(value));

		emitter.fire(1);
		listener.dispose();
		emitter.fire(2);

		expect(heard).toEqual([1]);
	});

	it('closes a webview panel as VS Code does, telling its listeners and refusing its webview', async () => {
		const panel = vscode.window.createWebviewPanel('type', 'Title', vscode.ViewColumn.One) as any;
		const closed = jest.fn();
		panel.onDidDispose(closed);
		const { webview } = panel;
		expect(await webview.postMessage('kept')).toBe(true);

		panel.dispose();

		expect(closed).toHaveBeenCalledTimes(1);
		expect(await webview.postMessage('dropped')).toBe(false);
		expect(panel.posted).toEqual(['kept']);
		expect(() => panel.webview).toThrow('Webview is disposed');
	});

	it('hands the host what the webview sends', () => {
		const panel = vscode.window.createWebviewPanel('type', 'Title', vscode.ViewColumn.One) as any;
		const listener = jest.fn();
		panel.webview.onDidReceiveMessage(listener);

		panel.receive({ type: 'ready' });

		expect(listener).toHaveBeenCalledWith({ type: 'ready' });
	});

	test.each([
		{ base: 'a path', from: '/workspace-root' },
		{ base: 'an address', from: vscode.Uri.file('/workspace-root') },
		{
			base: 'a workspace folder',
			from: { uri: vscode.Uri.file('/workspace-root'), name: 'workspace-root', index: 0 },
		},
	])('builds a relative pattern from $base', ({ from }) => {
		const pattern = new vscode.RelativePattern(from as vscode.WorkspaceFolder, '**/*.md');

		expect(pattern).toMatchObject({ base: '/workspace-root', pattern: '**/*.md' });
	});
});
