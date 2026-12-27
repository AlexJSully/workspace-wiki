import * as fs from 'node:fs';
import * as path from 'node:path';

/** The parts of `package.json` that decide what an untrusted workspace can set. */
interface Manifest {
	capabilities: {
		untrustedWorkspaces: {
			supported: boolean | 'limited';
			description?: string;
			restrictedConfigurations?: string[];
		};
	};
	contributes: { configuration: { properties: Record<string, unknown> } };
}

describe('package.json', () => {
	const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
	const { supported, description, restrictedConfigurations } = manifest.capabilities.untrustedWorkspaces;

	// VS Code reads `restrictedConfigurations` only when support is `limited`, and then needs a description.
	it('declares limited support for untrusted workspaces, and says why', () => {
		expect(supported).toBe('limited');
		expect(description).toBeTruthy();
	});

	it.each(['workspaceWiki.openWith', 'workspaceWiki.site.customCss'])(
		'withholds the value an untrusted workspace gives %s',
		(setting) => {
			expect(restrictedConfigurations).toContain(setting);
		},
	);

	// VS Code ignores an id that names no setting, so a misspelled or renamed one restricts nothing.
	it('restricts only settings it declares', () => {
		const declared = Object.keys(manifest.contributes.configuration.properties);

		expect(declared).toEqual(expect.arrayContaining(restrictedConfigurations ?? []));
	});
});
