# Testing Guide

This guide explains how to run and write tests for the Workspace Wiki extension.

## Test Types

- **Unit Tests**: Test individual functions and modules (Jest). The Docs Reader webview's modules run in [jsdom](https://github.com/jsdom/jsdom), a browser page simulated in Node.js, and the rest run in plain Node.js.
- **Desktop E2E Tests**: Validate extension behavior in a running VS Code instance (`@vscode/test-electron`).
- **Web E2E Tests**: Validate extension behavior in a browser extension host (`@vscode/test-web`). This is the only place the extension runs in a browser, so a runtime web regression surfaces here rather than in the unit or desktop suites.
- **Docs Reader Webview Tests**: Drive the [Docs Reader](../architecture/docs-reader.md) page in a browser with Cypress, against the extension's own host for it. Cypress cannot drive VS Code itself, so this is where clicks, rendering, search, themes, and accessibility of the Docs Reader are tested.

## Running Tests

- **Unit tests:**

    ```sh
    npm run test:jest
    ```

- **Desktop E2E tests:**

    ```sh
    npm run test:extension
    ```

- **Web E2E tests:**

    ```sh
    npm run test:web
    ```

    Runs headless Chromium against the [`example`](../../example/README.md) workspace. To open the same environment interactively, run `npm run run-in-browser`.

    Both scripts download a VS Code build on first use, roughly 53 MB, into `.vscode-test-web`. `npm run validate` includes the web suite, so it carries that cost too.

- **Docs Reader webview tests:**

    ```sh
    npm run test:cypress
    ```

    Builds the harness, serves it on port 5179, and runs every spec headless in Electron. `npm run test:cypress:open` opens the Cypress app on the same harness instead.

- **Watch mode:**

    ```sh
    npm run watch-tests
    ```

- **All tests (validation):**

    ```sh
    npm run validate
    ```

## Test Locations

- Unit tests: a `.test.ts` file beside each source file that holds logic, in `src/`, `scripts/`, and the repository root
- Desktop E2E tests: `src/**/*.e2e.test.ts`
- Web E2E tests: [`src/test/web/index.ts`](../../src/test/web/index.ts), driven by the runner in [`src/test/web/runner.ts`](../../src/test/web/runner.ts)
- Docs Reader webview tests: `cypress/e2e/*.cy.ts`, with commands in [`cypress/support/commands.ts`](../../cypress/support/commands.ts) and shared Markdown in [`cypress/support/samples.ts`](../../cypress/support/samples.ts)
- Test utilities: `src/test/`

## Docs Reader Webview Tests (Cypress)

The specs run against a standalone harness, not VS Code. [`src/docsReader/webview/harness/harness.ts`](../../src/docsReader/webview/harness/harness.ts) starts the webview app and the extension's own host for it over the files in [`fixtures.ts`](../../src/docsReader/webview/harness/fixtures.ts), so the tree, the pages, links, and search results are the extension's. Only the `vscode` module, which exists solely inside VS Code, is stood in for, by [`vscode.ts`](../../src/docsReader/webview/harness/vscode.ts). `node esbuild.js --harness` builds it into `out/harness/`, and `--serve` serves that folder. The harness page sets the extension's Content Security Policy directives, with the page's own origin in place of the webview's resource origin and scripts allowed from that origin rather than by nonce, so a change that would break under the policy fails here too.

The harness reads URL parameters:

| Parameter   | Values                               | Effect                                              |
| ----------- | ------------------------------------ | --------------------------------------------------- |
| `fixture`   | `default`, `noReadme`, `empty`       | Which files the workspace holds                     |
| `theme`     | `vscode`, `paper`, `slate`, `lagoon` | The `workspaceWiki.docsReader.theme` value          |
| `vscode`    | See below                            | The VS Code theme the page pretends to have         |
| `customCss` | `1`                                  | Loads a fixture user stylesheet                     |
| `logo`      | `0`                                  | Sends no logo                                       |
| `shortcut`  | `0`                                  | Turns the `/` shortcut off                          |
| `page`      | A workspace-relative path            | Opens on that page, as **Open in Docs Reader** does |
| `stream`    | `1`                                  | No tree; a search gets only `searchPending`         |
| `source`    | `repository`                         | Shows a repository, under its stricter image policy |

The values of `vscode` are `light2026` and `dark2026`, VS Code's default themes; `light` and `dark`, its Modern themes; and `hc` and `hcLight`, its high-contrast themes. [`harness.css`](../../src/docsReader/webview/harness/harness.css) holds the colours of each.

Specs drive it through the commands in [`commands.ts`](../../cypress/support/commands.ts), among them `cy.openReader(params)`, `cy.hostSends(message)` to play a host message, `cy.showMarkdown(content)` to replace the home page's Markdown, `cy.hostReceived(type)` to read what the webview posted (it retries with the assertions chained after it), and `cy.a11yCheck()` to run axe. `byTestId(id)` builds a `[data-testid]` selector.

| Spec                                                               | Covers                                                                                  |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| [`navigation.cy.ts`](../../cypress/e2e/navigation.cy.ts)           | Tree order, folders, breadcrumbs, history, landing page, narrow layouts                 |
| [`rendering.cy.ts`](../../cypress/e2e/rendering.cy.ts)             | Markdown, outline, code, Mermaid, images, HTML, binaries, sanitizing, live reload       |
| [`links.cy.ts`](../../cypress/e2e/links.cy.ts)                     | Left, middle, Ctrl and double clicks, anchors, open buttons, right-click menu context   |
| [`search.cy.ts`](../../cypress/e2e/search.cy.ts)                   | Suggestions, results, highlighting, shortcuts                                           |
| [`streaming.cy.ts`](../../cypress/e2e/streaming.cy.ts)             | Page before the tree, growing navigation, focus and scroll, early search                |
| [`repository.cy.ts`](../../cypress/e2e/repository.cy.ts)           | A repository's tree and titles, media held until a click, links left to the host        |
| [`branding-themes.cy.ts`](../../cypress/e2e/branding-themes.cy.ts) | Logo, name, the four themes, high contrast, custom stylesheets                          |
| [`accessibility.cy.ts`](../../cypress/e2e/accessibility.cy.ts)     | axe in every theme and width, focus, names, announcements, zoom, forced colours, motion |
| [`theme-vision.cy.ts`](../../cypress/e2e/theme-vision.cy.ts)       | Contrast in every theme, colour blindness, and marks that do not rely on colour         |

`theme-vision.cy.ts` measures what axe leaves out: focus rings, borders, icons, diagram lines, and the colours under the mouse. In `paper`, `slate`, and `lagoon` it measures everything again with four kinds of colour blindness simulated by [`colourVision.ts`](../../src/test/colourVision.ts).

In an end-to-end test with more than one group of steps, a one-sentence comment above each group says what the reader or the host does, or what is checked and why. A test with a single group has none, since its title says it.

`cypress-axe` injects axe with `eval`, which the harness's policy forbids, so `cy.a11yCheck()` loads the `axe.min.js` the harness build copies beside the page instead.

The Cypress specs have their own [`cypress/tsconfig.json`](../../cypress/tsconfig.json), which extends the root one and adds Cypress's types; `npm run check-types` checks both. A terminal inside VS Code inherits `ELECTRON_RUN_AS_NODE=1`, which stops Cypress's Electron from starting, so the scripts run through [`scripts/runWithoutElectronNode.mjs`](../../scripts/runWithoutElectronNode.mjs), which removes it.

## Jest Types in TypeScript Tests

Avoid triple-slash Jest references and extra `tsconfig` files. Jest globals are
available via the root `tsconfig.json` `types` entry, so tests can use
`describe`, `it`, `test`, and `expect` directly.

## Unit Test Coverage

**Tree Module Tests:**

- [`src/tree/buildTree.test.ts`](../../src/tree/buildTree.test.ts): Tests for file name normalization and tree building logic
- [`src/tree/treeProvider.test.ts`](../../src/tree/treeProvider.test.ts): Tests for WorkspaceWikiTreeProvider class methods

**Scanner Module Tests:**

- [`src/scanner/workspaceScanner.test.ts`](../../src/scanner/workspaceScanner.test.ts): Tests for workspace file scanning and filtering
- [`src/scanner/gitignore.test.ts`](../../src/scanner/gitignore.test.ts): Tests for `.gitignore` negation, parent exclusion, anchoring, nested overrides, multi-root isolation, and virtual file system schemes

**Docs Reader Webview Tests:**

- `src/docsReader/webview/*.test.ts`: Each module of the page, run together with the real modules it uses. [`src/test/browserApis.ts`](../../src/test/browserApis.ts) stands in for the browser features jsdom leaves out, such as `ResizeObserver` and element sizes, and lets a test control them. A small script stands in for Mermaid, which needs a real layout; the Cypress specs draw with the real one

**External Source Tests:**

- `src/sources/*.test.ts`: Repository addresses, the GitHub requests, listings, and the command. [`src/test/github.ts`](../../src/test/github.ts) stands in for GitHub, so no test uses the network

**Extension Tests:**

- [`src/extension.test.ts`](../../src/extension.test.ts): Tests for main extension functionality and integration

**Manifest Tests:**

- [`src/test/manifest.test.ts`](../../src/test/manifest.test.ts): Tests that `package.json` withholds the settings an untrusted workspace or a dev container could misuse. The desktop runner always starts VS Code with workspace trust turned off, so no E2E test opens a window in Restricted Mode

**E2E Tests:**

- [`src/extension.e2e.test.ts`](../../src/extension.e2e.test.ts): End-to-end tests for extension behavior in VS Code
- [`src/test/web/index.ts`](../../src/test/web/index.ts): Web extension host smoke tests, executed through the lightweight runner in [`src/test/web/runner.ts`](../../src/test/web/runner.ts)

## Example Directory for Testing

The `example/` directory contains a variety of files and folders used to test and demonstrate the Workspace Wiki extension's features. Use these files to verify:

- File type support and filtering (see `file-types-test/`)
- Handling of ignored and hidden files (see `ignore-files-test/`)
- Tree structure, index/README handling, and nested folders

You can toggle extension settings (such as `showHiddenFiles`) and observe how the Workspace Wiki tree updates to reflect these changes using the files in `example/`.

## Example Unit Test

```ts
import { normalizeTitle } from '@tree';

test('normalizeTitle converts file names to titles', () => {
	expect(normalizeTitle('userGuide.md')).toBe('User Guide');
	expect(normalizeTitle('api-reference.md')).toBe('Api Reference');
});
```

## Example E2E Test

```ts
import * as vscode from 'vscode';

test('Workspace Wiki tree appears', async () => {
  const tree = vscode.window.createTreeView('workspaceWiki', { treeDataProvider: ... });
  expect(tree).toBeDefined();
});
```

## Test Workflow Diagram

```mermaid
sequenceDiagram
    accTitle: Test Execution Flow
    accDescr: Shows the three test execution paths - npm run test:jest runs Jest unit tests, npm run test:extension runs desktop extension-host tests, and npm run test:web runs browser extension-host tests.
    participant Dev as Developer
    participant CLI as Command Line
    participant Jest as Jest Runner
    participant VSCodeDesktop as VS Code Desktop Test Runner
    participant VSCodeWeb as VS Code Web Test Runner
    Dev->>CLI: Run npm run test:jest
    CLI->>Jest: Start unit tests
    Jest-->>CLI: Test results
    Dev->>CLI: Run npm run test:extension
    CLI->>VSCodeDesktop: Launch desktop extension host
    VSCodeDesktop-->>CLI: Desktop E2E results
    Dev->>CLI: Run npm run test:web
    CLI->>VSCodeWeb: Launch browser extension host
    VSCodeWeb-->>CLI: Web E2E results
```

This diagram shows the flow for running unit, desktop E2E, and web E2E tests.
