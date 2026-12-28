import { createVscodeBridge } from './bridge';

/** The object `acquireVsCodeApi()` returns inside VS Code, which a test page does not have. */
function createApi() {
	let state: unknown = { saved: true };
	return {
		postMessage: jest.fn(),
		getState: () => state,
		setState: (next: unknown) => {
			state = next;
		},
	};
}

/** Delivers data to the page as VS Code does. */
function arrive(data: unknown): void {
	window.dispatchEvent(new MessageEvent('message', { data }));
}

describe('createVscodeBridge', () => {
	it('posts messages to VS Code', () => {
		const api = createApi();

		createVscodeBridge(api).post({ type: 'ready' });

		expect(api.postMessage).toHaveBeenCalledWith({ type: 'ready' });
	});

	it('reads and saves the state of the tab', () => {
		const bridge = createVscodeBridge(createApi());
		expect(bridge.getState()).toEqual({ saved: true });

		bridge.setState({ saved: false });

		expect(bridge.getState()).toEqual({ saved: false });
	});

	it('passes on host messages until told to stop', () => {
		const listener = jest.fn();
		const stop = createVscodeBridge(createApi()).subscribe(listener);

		arrive({ type: 'searchPending', query: 'a' });
		stop();
		arrive({ type: 'searchPending', query: 'b' });

		expect(listener.mock.calls).toEqual([[{ type: 'searchPending', query: 'a' }]]);
	});

	test.each([
		{ kind: 'nothing', data: undefined },
		{ kind: 'null', data: null },
		{ kind: 'text', data: 'hello' },
		{ kind: 'an object without a type', data: { query: 'a' } },
		{ kind: 'a type that is not text', data: { type: 1 } },
	])('ignores a message holding $kind', ({ data }) => {
		const listener = jest.fn();
		const stop = createVscodeBridge(createApi()).subscribe(listener);

		arrive(data);
		stop();

		expect(listener).not.toHaveBeenCalled();
	});
});
