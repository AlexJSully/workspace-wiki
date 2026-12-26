/** Calls running at once, so a large workspace does not hold thousands of open reads in memory. */
const LIMIT = 16;

/**
 * Applies an asynchronous function to every item, running a limited number at a time.
 *
 * @param items The items
 * @param apply Produces the result for one item; its first rejection rejects the whole call
 * @returns The results, in the order of the items
 */
export async function mapConcurrently<T, R>(items: readonly T[], apply: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await apply(items[index]);
		}
	};
	await Promise.all(Array.from({ length: LIMIT }, worker));
	return results;
}
