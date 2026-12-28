import { loadScript } from './loadScript';

/** The scripts added to the page, which jsdom does not fetch, so each test ends the load itself. */
const added = () => [...document.head.querySelectorAll('script')];

describe('loadScript', () => {
	it('adds a script with the nonce, and resolves once it has run', async () => {
		const loading = loadScript('https://files.test/one.js', 'abc');
		const [script] = added();
		expect(script.src).toBe('https://files.test/one.js');
		expect(script.nonce).toBe('abc');

		script.dispatchEvent(new Event('load'));

		await expect(loading).resolves.toBeUndefined();
	});

	it('adds a script once, however often it is asked for', async () => {
		const first = loadScript('https://files.test/two.js', undefined);
		const second = loadScript('https://files.test/two.js', undefined);
		expect(added()).toHaveLength(1);

		added()[0].dispatchEvent(new Event('load'));
		await Promise.all([first, second]);
		await loadScript('https://files.test/two.js', undefined);

		expect(added()).toHaveLength(1);
	});

	it('names the script that failed, and tries again when next asked', async () => {
		const failed = loadScript('https://files.test/three.js', undefined);
		added()[0].dispatchEvent(new Event('error'));
		await expect(failed).rejects.toThrow('https://files.test/three.js could not be loaded');

		const retried = loadScript('https://files.test/three.js', undefined);
		expect(added()).toHaveLength(2);
		added()[1].dispatchEvent(new Event('load'));

		await expect(retried).resolves.toBeUndefined();
	});
});
