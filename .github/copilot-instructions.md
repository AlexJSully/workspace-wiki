# Copilot Instructions for Workspace Wiki Extension

This guide enables AI coding agents to be immediately productive in the Workspace Wiki VS Code extension codebase. It summarizes architecture, workflows, conventions, and integration points unique to this project.

## Agent Mode Workflow Requirements

**Todo Checklist Enforcement:**

- Whenever you receive a prompt in Agent mode, always break down the prompt into a granular Todo checklist before starting work. Each checklist item should be actionable and specific, making progress easy to follow.
- After completing each Todo item, run `npm run validate` to ensure all validations pass before marking the item as complete or moving to the next item. Do not proceed to the next Todo or consider the work complete unless all validations pass.
- **After every code, agent, or workflow change:**
    - Update the `docs/` directory (except `docs/project/design-doc.md`) to ensure it is always the canonical, up-to-date source of truth for architecture, usage, and workflows.
    - **Update or add unit tests and E2E tests (e.g., `src/extension.test.ts`, `src/extension.e2e.test.ts`) to ensure reproducibility, idempotency, and prevent regression.**
    - Never delete a unit or E2E test unless the method or feature it tests has been deleted or is no longer applicable. This is critical for regression and breaking change prevention.
- Use mermaid diagrams, code snippets, and examples in `docs/` as much as possible to maximize clarity and maintainability.
- Display the current checklist and status to the user at every step.

**CRITICAL - Problem Solving Philosophy:**

- **NEVER delete or remove content/code/features to "fix" errors or problems** - this is avoiding the problem, not solving it.
- When encountering linting errors, validation failures, or bugs:
    - **FIRST**: Understand the root cause and why the error is occurring
    - **SECOND**: Research the proper configuration, setting, or code change to address the root cause
    - **THIRD**: Implement the proper fix that resolves the issue while preserving all intended functionality
- Examples of WRONG approaches:
    - ❌ Removing a heading to fix MD025 "multiple H1" error
    - ❌ Deleting a test to make test suite pass
    - ❌ Commenting out code to fix a linting error
    - ❌ Removing a feature because it has a bug
- Examples of CORRECT approaches:
    - ✅ Configuring MD025 with `front_matter_title` to recognize YAML front matter
    - ✅ Fixing the test logic or updating it to match new behavior
    - ✅ Adjusting linting rules or fixing the code to comply with them
    - ✅ Debugging and fixing the bug in the feature
- **The goal is to solve problems, not hide them.** Every piece of content, code, and functionality exists for a reason - preserve it while fixing the underlying issue.

**Example Workflow:**

1. Receive prompt.
2. Break down into Todo checklist items.
3. Mark one item as in-progress, complete the work.
4. Run `npm run validate`.
5. If validation passes, mark item as complete and move to next. If not, fix issues before proceeding.
6. Repeat until all items are complete and validated.

**Note:** This workflow applies to all Agent mode prompts and should be followed strictly for every coding session. If there is ever a discrepancy between code, agent instructions, and `docs/`, the `docs/` directory (except `design-doc.md`) must be updated to match the current implementation.

## Big Picture Architecture

- **Purpose:** Presents workspace documentation files in a sidebar tree view for fast preview and editing.
- **Main Components:**
    - **Scanner/Indexer:** Uses `workspace.findFiles` to discover docs on each scan; no caching or file watching (the tree re-scans on refresh).
    - **TreeDataProvider:** Implements VS Code's tree view, applies ordering rules (README first, folders display their own name with `index.md` as a child, alphabetical otherwise).
    - **Preview/Open Controller:** Handles user interactions, opens files in preview/editor modes.
    - **Settings Manager:** Reads extension config from `workspaceWiki` namespace.
    - **Sync Module:** Reveals active file in the tree.
    - **Docs Reader:** Shows the same tree and its rendered documents in a webview tab (`src/docsReader/`), with search and themes.
    - **Utilities:** Title normalization, mime-type detection.

## Developer Workflows

**Testing Requirements:**

- Whenever any changes are made within the codebase, both unit tests and end-to-end (e2e) tests must be created or updated.
- For example, changes to `src/extension.ts` require:
    - Unit tests in `src/extension.test.ts`
    - E2E tests in `src/extension.e2e.test.ts`
- Test files should be located in the same directory as the file being tested (e.g., `src/extension.test.ts` for `src/extension.ts`).
- The `src/test` directory is reserved for testing utilities and setup scripts (e.g., `setupTests.ts`).
- Unit tests should cover all exported functions and logic.
- E2E tests should validate extension behavior in a running VS Code environment.
- Use `npm run test:jest` for Jest unit tests.
- Use `npm run test:extension` for integration/e2e tests (via `vscode-test`).
- Use `npm run watch-tests` for live test compilation.
- Changes to the Docs Reader webview (`src/docsReader/webview/`) also need Cypress specs in `cypress/e2e/`, run with `npm run test:cypress` against the harness in `src/docsReader/webview/harness/`. See `docs/usage/testing.md`.
- Each webview module also has a unit test beside it, which Jest runs in jsdom. Use the stand-ins in `src/test/browserApis.ts` for browser features jsdom leaves out.
- In an e2e test with more than one group of steps, put a one-sentence comment above each group that says what the reader or the host does, or what is checked and why.
- Test files must match `**.test.ts` (unit) and `**.e2e.test.ts` (e2e) and sit beside the file they test (e.g. `src/utils/textUtils.test.ts`). The `src/test/` directory holds only shared testing utilities (`mocks.ts`, `setupTests.ts`).

**CRITICAL - Test Preservation:**

- **NEVER delete existing unit tests or E2E tests** when making changes or improvements to the codebase.
- Existing tests serve as regression protection and validate current functionality.
- If tests need modification due to API changes, **update** them to match new behavior, don't delete them.
- When adding new features, **add new tests** alongside existing ones.
- All tests must continue to pass after any changes - use `npm run validate` to verify.
- Deleting tests removes safety nets and can lead to undetected regressions in production.

**Test Table Format (Data-Driven Testing):**

- Use Jest's `test.each()` or `describe.each()` for testing multiple similar scenarios with different inputs.
- **Benefits**: Reduces code duplication, improves readability, makes it easy to add new test cases.
- **Format**: Use array of objects with descriptive properties for clarity:

    ```typescript
    test.each([
    	{ input: 'test.md', expected: 'md', description: 'markdown file' },
    	{ input: 'README', expected: '', description: 'file without extension' },
    	{ input: null, expected: '', description: 'null input' },
    ])('should handle $description: $input', ({ input, expected }) => {
    	expect(getFileExtension(input as any)).toBe(expected);
    });
    ```

- **When to Use**:
    - Testing the same function with different inputs and expected outputs
    - Validating edge cases (null, undefined, empty string, invalid types)
    - Testing multiple file types, formats, or patterns
    - Verifying consistent behavior across similar scenarios
- **Best Practices**:
    - Include a `description` field for clear test naming
    - Use `$variable` syntax in test names for dynamic test descriptions
    - Group related test tables together (e.g., all edge cases, all valid inputs)
    - Add comments to explain complex test scenarios
    - For functions with optional parameters, create separate test tables
- **Example from codebase**: See [src/utils/textUtils.test.ts](../src/utils/textUtils.test.ts) for comprehensive examples of table-driven testing.

- **Lint:**
    - Use `npm run lint` (TypeScript ESLint config in `eslint.config.mjs`).
- **Debug:**
    - Launch with VS Code's "Run Extension" config (`.vscode/launch.json`).
    - Set breakpoints in `src/extension.ts`.

## Project-Specific Conventions

- **Ordering:** README at root is always top; folders display their own normalized name with any `index.md` shown as a child; alphabetical sorting elsewhere.
- **TypeScript Config:** Use only the root `tsconfig.json`. Do not create per-purpose `tsconfig` files. The one exception is `cypress/tsconfig.json`, which extends the root config to add Cypress's types, since those clash with Jest's.
- **Host vs. webview globals:** `tsconfig.json` includes the `DOM` lib for the Docs Reader webview, so ESLint, not the compiler, keeps DOM globals (`window`, `document`, ...) out of extension-host code. Only `src/docsReader/webview/` may use them.
- **Supported File Types:** `.md`, `.markdown`, `.txt` by default; `.pdf`, `.html` opt-in via settings.
- **Settings:** All config under `workspaceWiki` namespace (see design doc for full schema).
- **Excludes:** Respects `excludeGlobs` and `.gitignore` for scanning.
- **Strict TypeScript:** Enforced via `tsconfig.json`.
- **ESLint:** Custom rules for naming conventions and code style.

**Path Handling:**

- **NEVER use developer-specific paths** (e.g., usernames, home directories, or absolute paths like `/Users/joohyun/...` or `/Users/user/...`) in code, comments, documentation, or anywhere in the codebase.
- **ALWAYS use generic workspace root examples** (e.g., `/workspace-root/...` or `/project-root/...`) in all documentation and examples.
- All code, comments, tests, and documentation must be portable and not reference any developer's local system.
- Use relative paths in documentation when linking to files within the project.
- When providing examples, use placeholder paths that are clearly generic and environment-agnostic.
- **This rule applies to ALL content including comments, test data, documentation, and code examples.**

## Integration Points

- **VS Code API:** TreeDataProvider, commands, workspace, window, configuration.
- **External Libraries:**
    - `esbuild` for bundling.
    - `@vscode/test-electron` for integration tests.
- **Extension Settings:**
    - Add new settings via `contributes.configuration` in `package.json`.

## Key Files & Directories

- `src/extension.ts`: Main extension logic.
- `esbuild.js`: Build pipeline.
- `eslint.config.mjs`: Linting rules.
- `src/extension.test.ts`: Example test.
- `.vscode/launch.json`, `.vscode/tasks.json`: Debug and build tasks.
- `docs/project/design-doc.md`: Architecture and implementation details.
- `.github/agents/`: Specialized AI agent configurations for domain expertise.

## Examples

- **Tree Ordering:** See design doc for expected tree structure and ordering rules.
- **Settings Schema:** See design doc section 7 for example config.

## Edge Cases

- Large repos: Use `maxSearchDepth` setting.
- Case-insensitive filesystems: Treat `README.md` and `readme.md` as equivalent.
- Binary files: Avoid opening as text.
- Symlinks: Do not follow by default.

## Specialized AI Agents

This project includes specialized AI agent configurations for targeted assistance:

### Available Agents

- **Extension Developer** (`.github/agents/extension-developer.md`): VS Code API expertise, TypeScript patterns, extension architecture
- **Tester** (`.github/agents/tester.md`): Jest testing, E2E tests, quality assurance strategies
- **Security** (`.github/agents/security.md`): Security best practices, vulnerability prevention, secure coding
- **Accessibility** (`.github/agents/accessibility.md`): WCAG compliance, inclusive design, screen reader support
- **Performance** (`.github/agents/performance.md`): Optimization techniques, profiling, memory management
- **Documentation** (`.github/agents/documentation.md`): Technical writing, API docs, user guides

### Using Agents

- **Single Domain**: Use specific agents for focused expertise (e.g., `@tester` for test-related tasks)
- **Multi-Domain**: Combine agents for complex features (e.g., `@extension-developer @security @tester`)
- **Code Reviews**: Include relevant agents for comprehensive feedback
- **Quality Gates**: Always use `@tester` for test coverage and `@security` for security reviews

See `.github/agents.md` for detailed usage patterns and examples.

---

For unclear or incomplete sections, please provide feedback to improve these instructions.
