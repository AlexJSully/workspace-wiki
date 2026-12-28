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
	contributes: { configuration: { properties: Record<string, { scope?: string }> } };
}

describe('package.json', () => {
	const manifest: Manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));
	const { supported, description, restrictedConfigurations } = manifest.capabilities.untrustedWorkspaces;

	// VS Code reads `restrictedConfigurations` only when support is `limited`, and then needs a description.
	it('declares limited support for untrusted workspaces, and says why', () => {
		expect(supported).toBe('limited');
		expect(description).toBeTruthy();
	});

	it('withholds the stylesheets an untrusted workspace names', () => {
		expect(restrictedConfigurations).toContain('workspaceWiki.site.customCss');
	});

	// VS Code reports a dev container's settings as the user's own, except for `application` settings.
	it('lets no workspace or dev container set the commands a click runs', () => {
		expect(manifest.contributes.configuration.properties['workspaceWiki.openWith'].scope).toBe('application');
	});

	// VS Code ignores an id that names no setting, so a misspelled or renamed one restricts nothing.
	it('restricts only settings it declares', () => {
		const declared = Object.keys(manifest.contributes.configuration.properties);

		expect(declared).toEqual(expect.arrayContaining(restrictedConfigurations ?? []));
	});
});
