# CI/CD Workflows

The project uses GitHub Actions for continuous integration and code quality assurance. The workflows are [`code-qa-js.yaml`](../../.github/workflows/code-qa-js.yaml), [`code-qa-markdown.yaml`](../../.github/workflows/code-qa-markdown.yaml), and [`all-checks-green.yaml`](../../.github/workflows/all-checks-green.yaml), which combines the results of the others into one status.

## Available Workflows

### JavaScript/TypeScript Quality Assurance

**File:** [`.github/workflows/code-qa-js.yaml`](../../.github/workflows/code-qa-js.yaml)

**Purpose:** Ensures code quality for all JavaScript and TypeScript files in the project.

**Triggers:**

- Push to `main` branch
- Pull requests to `main` branch
- Changes to JS/TS files, configs, or the workflow itself

**File Patterns Monitored:**

- `**/*.css` - Stylesheets
- `**/*.js`, `**/*.jsx` - JavaScript files
- `**/*.mjs` - ECMAScript module files
- `**/*.ts`, `**/*.tsx` - TypeScript files
- `**/*.json` - Configuration files
- `cypress/**`, [`cypress.config.ts`](../../cypress.config.ts) - Docs Reader webview tests
- [`esbuild.js`](../../esbuild.js) - Build configuration
- [`jest.config.js`](../../jest.config.js) - Test configuration
- `package*.json` - Dependencies
- `src/**` - Source code directory
- `tsconfig*.json` - TypeScript configuration

**Quality Checks:**

- **Build Extension:** Runs `npm run compile`
- **Code Formatting Check:** Runs `npm run prettier:check`
- **TypeScript Type Check:** Runs `npm run check-types`
- **ESLint Check:** Runs `npm run lint`
- **Unit Tests:** Runs `npm run test:jest`
- **Desktop Extension Tests:** Runs `xvfb-run -a npm run test:extension`
- **Web Extension Tests:** Runs `npm run test:web`
- **Docs Reader Webview Tests:** Runs `xvfb-run -a npm run test:cypress`, after installing the Cypress binary (cached in `~/.cache/Cypress`), and uploads `cypress/screenshots` when it fails

**Node.js Version:** 26.x

### Markdown Quality Assurance

**File:** [`.github/workflows/code-qa-markdown.yaml`](../../.github/workflows/code-qa-markdown.yaml)

**Purpose:** Maintains consistent markdown formatting and quality across documentation.

**Triggers:**

- Push to `main` branch
- Pull requests to `main` branch
- Changes to markdown files or linting configuration

**File Patterns Monitored:**

- `**/*.md` - All `.md` files
- [`.markdownlint.json`](../../.markdownlint.json) - Rule configuration
- [`.markdownlint-cli2.jsonc`](../../.markdownlint-cli2.jsonc) - CLI configuration: lint globs and explicitly excluded files
- [`.gitignore`](../../.gitignore) - Ignored paths are also excluded from linting (the config's `gitignore` option)
- `package*.json` - Dependencies for markdown tools

**Quality Checks:**

- **Markdownlint:** Runs `npm run lint:markdown` using `markdownlint-cli2`

**Node.js Version:** 26.x

### All Checks Green

**File:** [`.github/workflows/all-checks-green.yaml`](../../.github/workflows/all-checks-green.yaml)

**Purpose:** Posts one commit status, `All checks green`, on a pull request's head commit. A branch ruleset can require this one status instead of each workflow, because a workflow that its path filter skips does not block it.

**Triggers:**

- A pull request that is not a draft is opened, updated, reopened, or marked ready for review
- Another workflow starts or completes on a pull request, including as a re-run

GitHub reads the second trigger from the default branch, so a change to it takes effect after it is merged.

**One run at a time:** Each pull request has at most one active run. A new commit cancels it. Any other event waits for it to finish, and the newest waiting event replaces an older one.

**Result:** Each run waits 20 seconds for the other workflows to register, then reads the workflow runs on the pull request's newest commit. It counts only the workflows defined in `.github/workflows/`.

```mermaid
flowchart TD
    accTitle: How the All checks green status is decided
    accDescr: After a 20 second wait the workflow reads every other workflow run on the commit. If the runs cannot be read, the status is error. If any run failed or was cancelled, the status is failure. Otherwise, if any run is unfinished, the status is pending. Otherwise the status is success, including when no other workflow ran.
    A[Wait 20 seconds] --> B{Runs readable?}
    B -->|No| C[error]
    B -->|Yes| D{Any run failed or cancelled?}
    D -->|Yes| E[failure]
    D -->|No| F{Any run unfinished?}
    F -->|Yes| G[pending]
    F -->|No| H[success]
```

A re-run sets the status back to `pending`, and its new result replaces the old one.

**Not counted:** Pull request reviews, Copilot, checks and commit statuses from other apps, and workflow runs that are waiting for a person's approval. A fork's pull request can therefore be `success` before a maintainer allows its workflows to run.

**Requiring it:** In the branch ruleset, require the status `All checks green` with GitHub Actions as its source. Do not require the job `Evaluate checks`, which succeeds even when it posts a `failure` status.

**Forks:** A pull request from a fork gets its status when another workflow completes. If no other workflow runs, no status is posted, and a required status then needs a ruleset bypass to merge.

## Workflow Integration

The two quality assurance workflows work together to ensure:

1. **Code Quality:** All TypeScript code meets style guidelines and passes tests
2. **Documentation Quality:** All markdown documentation is properly formatted
3. **Build Integrity:** The extension can be successfully built and tested
4. **Continuous Validation:** Every change is automatically verified

## Running Workflows Locally

To run the same checks locally before pushing:

```bash
# Install dependencies
npm ci

# Run all validation checks (same as CI), then package the VSIX
npm run validate

# Individual checks
npm run lint              # ESLint validation
npm run lint:markdown     # Markdown linting
npm run test:jest         # Jest unit tests
npm run test:extension    # E2E tests
npm run compile           # TypeScript compilation
npm run package           # Production extension bundle
```

## Workflow Configuration

### Permissions

The two quality assurance workflows use minimal permissions:

- `contents: read` - Read repository contents only

All Checks Green does not check out the repository. It uses:

- `actions: read` - Read workflow runs
- `pull-requests: read` - Find the pull request's newest commit
- `statuses: write` - Post its commit status

### Strategy

The two quality assurance workflows use:

- **Operating System:** Ubuntu Latest (Linux)
- **Node.js Version:** 26.x (configured through a matrix with one entry)
- **Dependency Caching:** Automatic npm cache management

All Checks Green runs on `ubuntu-slim`, a single-CPU runner.

### Performance Optimizations

- **Path-based Triggers:** The two quality assurance workflows only run when relevant files change
- **Dependency Caching:** npm dependencies are cached between runs
- **Parallel Execution:** The two quality assurance workflows run concurrently when a change triggers both

## Best Practices

1. **Always validate locally** before pushing using `npm run validate`
2. **Fix workflow failures immediately** - broken CI blocks all development
3. **Keep workflow files updated** when adding new tools or dependencies
4. **Monitor workflow performance** and optimize slow steps
5. **Use meaningful commit messages** that help identify what triggers workflows

See also:

- [Testing Guide](./testing.md)
- [Development Setup](./setup.md)
