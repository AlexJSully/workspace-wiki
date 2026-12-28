import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

/** Runs the script on a command, from a terminal that has ELECTRON_RUN_AS_NODE set. */
function run(...command: string[]) {
	return spawnSync(process.execPath, [path.join(__dirname, 'runWithoutElectronNode.mjs'), ...command], {
		encoding: 'utf8',
		env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', KEPT: 'yes' },
	});
}

describe('runWithoutElectronNode', () => {
	it('runs the command with its arguments, without the variable and with every other', () => {
		const print = 'console.log(process.env.ELECTRON_RUN_AS_NODE, process.env.KEPT, process.argv[1])';

		expect(run(process.execPath, '-e', print, 'two words').stdout).toBe('undefined yes two words\n');
	});

	test.each([{ code: 0 }, { code: 3 }])("exits with the command's own code $code", ({ code }) => {
		expect(run(process.execPath, '-e', `process.exit(${code})`).status).toBe(code);
	});

	it('fails when the command is stopped by a signal', () => {
		expect(run(process.execPath, '-e', "process.kill(process.pid, 'SIGTERM')").status).toBe(1);
	});

	it('fails with the reason when the command does not exist', () => {
		const { status, stderr } = run('no-such-command');

		expect(status).toBe(1);
		expect(stderr).toContain('no-such-command');
	});

	it('fails with its usage when given no command', () => {
		const { status, stderr } = run();

		expect(status).toBe(1);
		expect(stderr).toContain('Usage: ');
	});
});
