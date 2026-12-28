import type { BuildResult, Metafile, PluginBuild } from 'esbuild';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const { bundledPackages, esbuildProblemMatcherPlugin, writeMermaid, writeNotices } = require('./esbuild');

let folder: string;
beforeEach(() => {
	folder = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-wiki-build-'));
});
afterEach(() => {
	fs.rmSync(folder, { recursive: true });
});

/** Describes a bundle by the files it includes. */
const bundleOf = (...inputs: string[]) =>
	({ inputs: Object.fromEntries(inputs.map((input) => [input, { bytes: 1, imports: [] }])) }) as unknown as Metafile;

describe('bundledPackages', () => {
	it('finds each package once, by its innermost folder', () => {
		const packages = bundledPackages(
			bundleOf(
				'src/extension.ts',
				'node_modules/ignore/index.js',
				'node_modules/ignore/lib/a.js',
				'node_modules/@scope/name/index.js',
				'node_modules/outer/node_modules/inner/index.js',
			),
		);

		expect([...packages]).toEqual([
			['ignore', path.resolve('node_modules/ignore')],
			['@scope/name', path.resolve('node_modules/@scope/name')],
			['inner', path.resolve('node_modules/outer/node_modules/inner')],
		]);
	});
});

describe('writeNotices', () => {
	/** Installs a package in the test folder; returns the path of a file in it. */
	function install(name: string, files: Record<string, string>): string {
		const root = path.join(folder, 'node_modules', name);
		fs.mkdirSync(root, { recursive: true });
		for (const [file, text] of Object.entries(files)) {
			fs.writeFileSync(path.join(root, file), text);
		}
		return path.join(root, 'index.js');
	}

	it('lists the licence of every bundled package and of Mermaid, by name', async () => {
		const zebra = install('zebra', { 'package.json': '{"version":"1.0.0"}', LICENCE: '\nZebra licence\n' });
		const apple = install('apple', { 'package.json': '{"version":"2.0.0","license":"MIT"}' });
		const outfile = path.join(folder, 'notices.txt');

		await writeNotices([bundleOf(zebra), undefined, bundleOf(apple, zebra)], outfile);

		const notices = fs.readFileSync(outfile, 'utf8');
		expect(notices.match(/^\S+ \d+\.\d+\.\d+$/gm)?.map((heading) => heading.split(' ')[0])).toEqual([
			'apple',
			'mermaid',
			'zebra',
		]);
		expect(notices).toContain('apple 2.0.0\n-----------\n\nLicense: MIT\n');
		expect(notices).toContain('zebra 1.0.0\n-----------\n\nZebra licence\n');
	});
});

describe('writeMermaid', () => {
	it('writes the bundle as text in ASCII that reads back as the same script', async () => {
		await writeMermaid(folder);

		const script = fs.readFileSync(path.join(folder, 'mermaid.js'), 'utf8');
		expect(/[^\0-\x7f]/.test(script)).toBe(false);
		const source: string = JSON.parse(script.slice('window.mermaidSource = '.length, -';\n'.length));
		const unescaped = source.replace(/\\u([0-9a-f]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
		const bundle = fs.readFileSync(require.resolve('mermaid/dist/mermaid.min.js'), 'utf8');
		const plain = bundle.replace(/\\u([0-9a-f]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
		expect(unescaped === plain).toBe(true);
	});
});

describe('esbuildProblemMatcherPlugin', () => {
	/** Registers the plugin for a target; returns how to start and end its build. */
	function plug(name: string) {
		let start = () => {};
		let end = (_result: Partial<BuildResult>) => {};
		esbuildProblemMatcherPlugin(name).setup({
			onStart: (callback: typeof start) => {
				start = callback;
			},
			onEnd: (callback: typeof end) => {
				end = callback;
			},
		} as unknown as PluginBuild);
		return { start: () => start(), end: (errors: unknown[] = []) => end({ errors } as Partial<BuildResult>) };
	}

	it('says the build has finished only once every target has', () => {
		const log = jest.spyOn(console, 'log').mockImplementation();
		const [desktop, web] = [plug('desktop'), plug('web')];

		desktop.start();
		web.start();
		web.end();
		desktop.end();

		expect(log.mock.calls.flat()).toEqual([
			'[watch] build started',
			'[watch] web built',
			'[watch] desktop built',
			'[watch] build finished',
		]);
	});

	it('reports each error, with its place when it has one', () => {
		jest.spyOn(console, 'log').mockImplementation();
		const error = jest.spyOn(console, 'error').mockImplementation();
		const target = plug('desktop');

		target.start();
		target.end([
			{ text: 'Bad token', location: { file: 'src/a.ts', line: 3, column: 7 } },
			{ text: 'No entry point', location: null },
		]);

		expect(error.mock.calls.flat()).toEqual([
			'✘ [ERROR] Bad token',
			'    src/a.ts:3:7:',
			'✘ [ERROR] No entry point',
		]);
	});
});
