import { mapConcurrently } from './concurrency';

describe('mapConcurrently', () => {
	it('returns the results in the order of the items, whichever finishes first', async () => {
		const results = await mapConcurrently([30, 1, 10], async (delay) => {
			await new Promise((resolve) => setTimeout(resolve, delay));
			return delay * 2;
		});

		expect(results).toEqual([60, 2, 20]);
	});

	it('runs 16 at a time', async () => {
		let running = 0;
		let most = 0;

		await mapConcurrently(Array.from({ length: 100 }), async () => {
			most = Math.max(most, ++running);
			await new Promise((resolve) => setImmediate(resolve));
			running--;
		});

		expect(most).toBe(16);
	});

	it('rejects with the first failure', async () => {
		const failing = mapConcurrently([1, 2], async (item) => {
			throw new Error(`item ${item}`);
		});

		await expect(failing).rejects.toThrow('item 1');
	});
});
