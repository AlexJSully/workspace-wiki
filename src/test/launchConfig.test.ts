import * as path from 'node:path';
import * as ts from 'typescript';

/** One entry of `.vscode/launch.json`. */
interface LaunchConfiguration {
	name: string;
	type: string;
	debugWebWorkerHost?: boolean;
	autoAttachChildProcesses?: boolean;
}

describe('.vscode/launch.json', () => {
	// VS Code loads the system certificates in a worker thread before an extension's first request. Under
	// the debugger that thread waits to be attached to, and until then no request is sent.
	it('attaches the debugger to worker threads in every desktop extension window, so requests are sent', () => {
		const file = path.join(__dirname, '../../.vscode/launch.json');
		const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
		expect(error).toBeUndefined();

		const { configurations } = config as { configurations: LaunchConfiguration[] };
		const desktop = configurations.filter(
			({ type, debugWebWorkerHost }) => type === 'extensionHost' && !debugWebWorkerHost,
		);

		expect(desktop.map(({ name }) => name)).toContain('Run Extension');
		expect(desktop.filter(({ autoAttachChildProcesses }) => autoAttachChildProcesses !== true)).toEqual([]);
	});
});
