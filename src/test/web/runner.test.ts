import { ok, strictEqual } from './runner';

/** Loads a copy of the runner with no tests registered. */
function load(): typeof import('./runner') {
	let loaded: typeof import('./runner') | undefined;
	jest.isolateModules(() => {
		loaded = require('./runner');
	});
	return loaded!;
}

describe('ok', () => {
	test.each([{ value: 0 }, { value: '' }, { value: undefined }])('fails for $value with the message', ({ value }) => {
		expect(() => ok(value, 'needs a value')).toThrow('needs a value');
	});

	it('passes for a value that is present', () => {
		expect(() => ok([], 'needs a value')).not.toThrow();
	});
});

describe('strictEqual', () => {
	it('fails for values that are only loosely equal, naming both', () => {
		expect(() => strictEqual<unknown>('1', 1, 'the count')).toThrow('the count (expected 1, received 1)');
	});

	it('passes for the same value', () => {
		expect(() => strictEqual(1, 1, 'the count')).not.toThrow();
	});
});

describe('runRegistered', () => {
	it('runs every test in order, waiting for each', async () => {
		const log = jest.spyOn(console, 'log').mockImplementation();
		const { test: register, runRegistered } = load();
		const order: string[] = [];
		register('slow', async () => {
			await new Promise((resolve) => setImmediate(resolve));
			order.push('slow');
		});
		register('fast', () => {
			order.push('fast');
		});

		await runRegistered();

		expect(order).toEqual(['slow', 'fast']);
		expect(log).toHaveBeenLastCalledWith('\n2/2 web tests passed');
	});

	it('runs the tests after a failure, then rejects with every one that failed', async () => {
		const log = jest.spyOn(console, 'log').mockImplementation();
		jest.spyOn(console, 'error').mockImplementation();
		const { test: register, runRegistered } = load();
		register('throws', () => {
			throw new Error('broken');
		});
		register('rejects', () => Promise.reject('no reason'));
		register('works', () => undefined);

		await expect(runRegistered()).rejects.toThrow('2 web test(s) failed:\nthrows: broken\nrejects: no reason');

		expect(log).toHaveBeenLastCalledWith('\n1/3 web tests passed');
	});
});
