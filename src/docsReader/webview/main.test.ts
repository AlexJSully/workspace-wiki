/** Loads the bundle's entry point, which starts the Docs Reader as it loads. */
function load(): void {
	jest.isolateModules(() => {
		require('./main');
	});
}

describe('the webview entry point', () => {
	it('starts the Docs Reader in the page, talking to VS Code', () => {
		document.body.innerHTML = '<div id="app"></div>';
		const postMessage = jest.fn();
		// VS Code supplies this function to every webview, and only to webviews.
		Object.assign(window, {
			acquireVsCodeApi: () => ({ postMessage, getState: () => undefined, setState: jest.fn() }),
		});

		load();

		expect(document.querySelector('#app > .wiki')).not.toBeNull();
		expect(postMessage).toHaveBeenCalledWith({ type: 'ready' });
	});

	it('does nothing in a page without a place for the Docs Reader', () => {
		const acquireVsCodeApi = jest.fn();
		Object.assign(window, { acquireVsCodeApi });

		load();

		expect(acquireVsCodeApi).not.toHaveBeenCalled();
	});
});
