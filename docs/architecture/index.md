# Architecture Overview

This section explains the overall architecture of the Workspace Wiki extension, including its main modules, data flow, and integration points with VS Code.

## Runtime targets

The extension runs in two extension hosts from one set of sources. [`esbuild.js`](../../esbuild.js) emits `dist/extension.js` for the Node host used by VS Code desktop, Cursor, and Antigravity, and `dist/web/extension.js` for the Web Worker host used by vscode.dev and github.dev. [`package.json`](../../package.json) points `main` at the first and `browser` at the second. Further bundles in `dist/webview/` (`reader.js`, plus `mermaid.js` loaded on demand) run in the [Docs Reader](./docs-reader.md) webview, a browser page in either host.

No module branches on its environment. Node built-ins do not resolve in a Web Worker, so every file read goes through `vscode.workspace.fs` and no source file imports `fs`, `path`, or references `Buffer`. Two guards hold that line. [`eslint.config.mjs`](../../eslint.config.mjs) restricts the `Buffer`, `process`, `__dirname`, and `__filename` globals outside test files, since tests legitimately use those and keep `node` in `types`, which leaves the compiler unable to flag them. It also restricts DOM-only globals such as `window`, `document`, and `HTMLElement` everywhere except the webview under `src/docsReader/webview/`: [`tsconfig.json`](../../tsconfig.json) sets `lib` to `ES2022` and `DOM` for the webview, and the `DOM` and `WebWorker` libs cannot be combined, so the compiler alone would accept a DOM global in host code. A Node built-in import is caught by the web bundle instead, since [`esbuild.js`](../../esbuild.js) builds it with esbuild's `browser` platform, where `fs` and `path` do not resolve.

The same rule shapes how paths are handled. `Uri.fsPath` carries no scheme information, so on a virtual file system such as `vscode-vfs://` it yields a path that no longer identifies the file. Modules therefore use `uri.toString()` for identity, `uri.path` for path structure, and `workspace.asRelativePath` for anything relative to a workspace folder.

## Main Components

- **[Scanner](../../src/scanner/workspaceScanner.ts)**: Discovers documentation files using `workspace.findFiles`, searching both supported extensions and `includeGlobs` patterns, applies exclude patterns, hidden-file and depth filters, and returns deduplicated URIs.
- **[Ignore Index](../../src/scanner/gitignore.ts)**: Resolves `.gitignore` rules across every workspace folder, including nested files and negation patterns, and reports whether a URI is ignored.
- **[Tree Source](../../src/tree/wikiTreeSource.ts)**: Loads the tree once for the sidebar and the Docs Reader, and publishes it as it grows.
- **[Tree Provider](../../src/tree/treeProvider.ts)**: Implements VS Code's `TreeDataProvider` interface over the tree source, and manages node mapping for sync.
- **[Tree Builder](../../src/tree/buildTree.ts)**: Constructs hierarchical tree from flat file list, calculates common base path, sorts nodes, handles folder/file relationships.
- **[Preview Controller](../../src/controllers/previewController.ts)**: Handles file opening with double-click detection (500ms threshold), manages preview vs editor modes, respects `openWith` configuration.
- **[Configuration Utilities](../../src/utils/configUtils.ts)**: Provides typed access to extension settings with default values.
- **[Text Utilities](../../src/utils/textUtils.ts)**: Reads YAML front matter through `vscode.workspace.fs`, normalizes file names to human-readable titles, preserves acronym casing, handles special cases (README).
- **[File Utilities](../../src/utils/fileUtils.ts)**: Path manipulation and glob pattern matching.
- **[Docs Reader](../../src/docsReader/readerPanel.ts)**: Shows the documents of the wiki tree in a webview tab, with navigation, search, rendered pages, and themes. See [Docs Reader](./docs-reader.md).
- **[External Sources](../../src/sources/openSource.ts)**: Opens the Docs Reader for a public GitHub repository or a folder outside the workspace. [`githubRequest.ts`](../../src/sources/githubRequest.ts) holds the only network requests the extension's code makes, which a lint rule enforces. See [Other repositories and folders](./docs-reader.md#other-repositories-and-folders).
- **[Sync Module](../../src/extension.ts)**: Integrated into main extension activation, reveals active file in tree with configurable delay, respects visibility state.

## Source Code Structure

```text
src/
├── extension.ts              # Extension activation, command registration, sync logic
├── controllers/
│   ├── index.ts
│   └── previewController.ts  # File opening, double-click detection
├── scanner/
│   ├── index.ts
│   ├── gitignore.ts          # .gitignore discovery and matching
│   └── workspaceScanner.ts   # File discovery, filtering
├── docsReader/
│   ├── index.ts
│   ├── protocol.ts           # Host and webview message types
│   ├── messages.ts           # Validation of webview messages and right-click context
│   ├── readerPanel.ts        # DocsReaderManager: tabs, tree, search, link checks
│   ├── readerTab.ts          # One Docs Reader tab: its page and its messages
│   ├── commands.ts           # The Docs Reader's right-click menu commands
│   ├── pageContent.ts        # File classification and reading
│   ├── search.ts             # Search index over document text
│   ├── searchDocs.ts         # Search ranking and snippets
│   ├── links.ts              # Link resolution
│   ├── branding.ts           # Logo detection
│   ├── linkWarning.ts        # The question asked before a link leaves another source's wiki
│   └── webview/              # The Docs Reader page: app, rendering, styles, Cypress harness
├── sources/
│   ├── index.ts
│   ├── openSource.ts         # The command, recent sources, and a Docs Reader for each open source
│   ├── repositorySpec.ts     # Parsing of repository names and addresses
│   ├── githubRequest.ts      # The only network requests: four read-only GitHub ones
│   ├── githubSource.ts       # A GitHub repository's files
│   ├── folderSource.ts       # A folder's files
│   ├── folderFilter.ts       # Folders the settings leave out
│   └── listedWorkspace.ts    # A WorkspaceLike over a list of files
├── test/
│   ├── github.ts             # Fake GitHub for tests
│   ├── mocks.ts              # Shared URI and WorkspaceLike mocks
│   ├── setupTests.ts         # Virtual vscode module for Jest
│   └── web/                  # Web extension host test runner and suite
├── tree/
│   ├── index.ts
│   ├── buildTree.ts          # Tree construction, sorting
│   ├── loadWikiTree.ts       # Scan plus build with the configured sort and acronyms; publishes the indexed-files context key
│   ├── treeProvider.ts       # VS Code TreeDataProvider implementation
│   └── wikiTreeSource.ts     # The loaded tree the sidebar and Docs Reader share
├── types/
│   ├── index.ts
│   ├── treeNode.ts           # TreeNode interface
│   └── workspaceLike.ts      # Injected workspace API, including file reads
└── utils/
    ├── index.ts
    ├── concurrency.ts        # Limits how many file reads run at once
    ├── configUtils.ts        # Configuration access
    ├── fileUtils.ts          # Path utilities
    └── textUtils.ts          # Front matter parsing, title normalization
```

## Subpages

- [Scanner](./scanner.md) - File discovery, filtering, and `.gitignore` handling
- [Tree Data Provider](./tree-data-provider.md) - Tree view implementation
- [Preview Controller](./preview-controller.md) - File opening behavior
- [Settings](./settings.md) - Configuration options
- [Sync Module](./sync.md) - Active file revelation
- [Utilities](./utilities.md) - Helper functions
- [Docs Reader](./docs-reader.md) - The webview that shows the wiki's documents

## Architecture Diagram

```mermaid
flowchart TB
    accTitle: Workspace Wiki Extension Architecture
    accDescr: Shows the relationships between the main modules - Extension activation, Scanner, the Tree Source shared by the Tree Provider and the Docs Reader, the External Sources that open the Docs Reader for other repositories and folders and read from GitHub, Controllers, Utilities, and the VS Code API they all interact with.
    subgraph Extension["Extension (src/extension.ts)"]
        A[activate]
        B[Command Registration]
        C[Sync Logic]
    end

    subgraph Scanner["Scanner (src/scanner/)"]
        D[scanWorkspaceDocs]
        E[Filter by Extensions]
        F[buildIgnoreIndex]
        G[Filter Hidden Files]
    end

    subgraph Tree["Tree (src/tree/)"]
        H[WorkspaceWikiTreeProvider]
        X[WikiTreeSource]
        I[buildTree]
        J[sortNodes]
        K[Node Mapping]
    end

    subgraph Reader["Docs Reader (src/docsReader/)"]
        V[DocsReaderManager]
        W[Webview app]
    end

    subgraph Sources["External sources (src/sources/)"]
        Y[ExternalReaders]
        Z[readGithub]
    end

    subgraph Controllers["Controllers (src/controllers/)"]
        L[handleFileClick]
        M[openInPreview]
        N[openInEditor]
    end

    subgraph Utils["Utilities (src/utils/)"]
        O[normalizeTitle]
        P[configUtils]
        Q[fileUtils]
    end

    subgraph VSCode["VS Code API"]
        R[TreeView]
        S[Commands]
        T[Workspace]
        U[Window]
    end

    A --> B
    A --> C
    A --> H
    B --> S
    C --> R

    H --> X
    X --> D
    D --> E
    E --> F
    F --> G
    G --> I
    I --> J
    I --> O

    H --> K
    K --> C

    R --> H
    H --> L
    L --> M
    L --> N
    M --> S
    N --> S

    A --> V
    A --> Y
    Y --> V
    Y --> Z
    Z -->|HTTPS GET| GH[GitHub]
    V --> X
    V --> W
    W --> V
    V --> M
    V --> N

    D --> T
    H --> P
    I --> O
    D --> Q
```

## Data Flow

```mermaid
sequenceDiagram
    accTitle: Workspace Wiki Data Flow
    accDescr: Shows the sequence from workspace open through extension activation, tree rendering, file click handling, and active-editor sync back to the user.
    participant User
    participant VSCode as VS Code
    participant Extension
    participant Scanner
    participant TreeProvider
    participant TreeSource as WikiTreeSource
    participant TreeView
    participant Controller

    User->>VSCode: Opens workspace
    VSCode->>Extension: activate()
    Extension->>TreeProvider: new WorkspaceWikiTreeProvider()
    Extension->>VSCode: createTreeView('workspaceWiki')
    VSCode->>TreeView: Create tree view

    TreeView->>TreeProvider: getChildren()
    TreeProvider->>TreeSource: load()
    TreeSource->>Scanner: scanWorkspaceDocs()
    Scanner->>VSCode: workspace.findFiles()
    VSCode-->>Scanner: File URIs
    Scanner-->>TreeSource: Filtered URIs
    loop until the tree is complete
        TreeSource->>TreeSource: buildTree(uris loaded so far)
        TreeSource-->>TreeProvider: onDidChange
        TreeProvider-->>TreeView: TreeItems
        TreeView-->>User: Display tree
    end

    User->>TreeView: Click file
    TreeView->>Controller: handleFileClick(uri)
    Controller->>Controller: Detect single/double click
    Controller->>VSCode: executeCommand(openWith)
    VSCode-->>User: Show file in editor

    User->>VSCode: Change active editor
    VSCode->>Extension: onDidChangeActiveTextEditor
    Extension->>TreeProvider: findNodeByUri()
    TreeProvider-->>Extension: TreeNode
    Extension->>TreeView: reveal(node)
    TreeView-->>User: Highlight file in tree
```
