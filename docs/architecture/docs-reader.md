# Docs Reader

The Docs Reader shows the documents of the sidebar tree in an editor tab: a header with the workspace name, logo, and search; a navigation tree; breadcrumbs; the rendered page; and an "On this page" outline. It runs entirely inside VS Code, on desktop and in VS Code for the Web. For the workspace, only the `https:` images its pages name are loaded over the network; it can also show [another repository or folder](#other-repositories-and-folders), and a GitHub repository is read over the network.

## Implementation

The Docs Reader has an extension-host half and a webview half, joined by the messages in [`src/docsReader/protocol.ts`](../../src/docsReader/protocol.ts).

| Module                                                              | Runs in        | Role                                                                                                      |
| ------------------------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------- |
| [`readerPanel.ts`](../../src/docsReader/readerPanel.ts)             | Extension host | `DocsReaderManager` owns the tabs, the shared tree, search, and the checks on every URI the webview names |
| [`readerTab.ts`](../../src/docsReader/readerTab.ts)                 | Extension host | `DocsReaderTab` writes one tab's webview document and answers its messages                                |
| [`messages.ts`](../../src/docsReader/messages.ts)                   | Extension host | Type-checks webview messages and right-click context, and serializes the tree for the webview             |
| [`commands.ts`](../../src/docsReader/commands.ts)                   | Extension host | Registers the right-click menu commands                                                                   |
| [`pageContent.ts`](../../src/docsReader/pageContent.ts)             | Extension host | Classifies a file and reads it through `workspace.fs`                                                     |
| [`search.ts`](../../src/docsReader/search.ts)                       | Extension host | `SearchIndex`, which reads document text once the tree is loaded and keeps it until the files change      |
| [`searchDocs.ts`](../../src/docsReader/searchDocs.ts)               | Both           | Ranking and snippets, free of the `vscode` module                                                         |
| [`links.ts`](../../src/docsReader/links.ts)                         | Extension host | Resolves a link written in a page to a wiki page, a workspace file, or an external URL                    |
| [`branding.ts`](../../src/docsReader/branding.ts)                   | Extension host | Finds the logo for the header and tab                                                                     |
| [`linkWarning.ts`](../../src/docsReader/linkWarning.ts)             | Extension host | Asks before a link out of another source's wiki opens                                                     |
| [`webview/app.ts`](../../src/docsReader/webview/app.ts)             | Webview        | `DocsReaderApp`: the page shell, routing and history, and link clicks                                     |
| [`webview/navTree.ts`](../../src/docsReader/webview/navTree.ts)     | Webview        | The navigation tree, rebuilt as the tree grows and updated in place as pages change; the breadcrumbs      |
| [`webview/searchBox.ts`](../../src/docsReader/webview/searchBox.ts) | Webview        | The header search box and its title suggestions                                                           |
| [`webview/toc.ts`](../../src/docsReader/webview/toc.ts)             | Webview        | The "On this page" outline                                                                                |
| [`webview/scrollers.ts`](../../src/docsReader/webview/scrollers.ts) | Webview        | Makes the code blocks and tables that scroll sideways named Tab stops                                     |
| [`webview/views.ts`](../../src/docsReader/webview/views.ts)         | Webview        | The page body, the open buttons, and the landing, results, message, and loading views                     |
| [`webview/render.ts`](../../src/docsReader/webview/render.ts)       | Webview        | Renders Markdown with markdown-it, sanitizes with DOMPurify, highlights with highlight.js                 |
| [`webview/pageMedia.ts`](../../src/docsReader/webview/pageMedia.ts) | Webview        | Placeholders, the warning bar, and the loaded images of another source's pages                            |
| [`webview/mermaid.ts`](../../src/docsReader/webview/mermaid.ts)     | Webview        | Draws diagrams in frames, from the first page that has one, and stops when the page is replaced           |
| [`webview/helpers.ts`](../../src/docsReader/webview/helpers.ts)     | Webview        | DOM-free logic: link classification, slugs, image paths, history, suggestions                             |
| [`webview/reader.css`](../../src/docsReader/webview/reader.css)     | Webview        | Layout and the four themes                                                                                |

The tree comes from the [`WikiTreeSource`](../../src/tree/wikiTreeSource.ts) the sidebar's [`WorkspaceWikiTreeProvider`](../../src/tree/treeProvider.ts) also uses, so both list the same documents, in the same order, under the same titles.

[`esbuild.js`](../../esbuild.js) builds the webview into `dist/webview/`: `reader.js`, `reader.css`, and `mermaid.js`, a script that holds Mermaid's browser bundle as text and loads only on pages with a diagram. The text is written in ASCII, with other characters escaped, because one character above Latin-1 makes the browser keep all of it at two bytes a character. A production build also writes `dist/THIRD_PARTY_NOTICES.txt`, the licence of every package bundled into the extension and webview, taken from the build's metafile.

## Opening the Docs Reader

- **Open Docs Reader** (`workspace-wiki.openDocsReader`), in the Workspace Wiki view's title bar and the Command Palette, opens the home page: the top-level README, or a list of top-level sections when there is none.
- **Open in Docs Reader** (`workspace-wiki.openInDocsReader`), on a file's right-click menu in the sidebar, the Explorer, and its editor tab, opens that file's page. The command takes a sidebar tree item or a bare URI.

The Explorer and editor-tab entries show only for wiki files. The most recently started [`loadWikiTree`](../../src/tree/loadWikiTree.ts) run sets the `workspaceWiki.indexedFiles` context key to an object keyed by every file's `uri.toString()`, and the menus' `when` clauses test `resource in workspaceWiki.indexedFiles`. Until the first scan sets that key, the entries show for every Markdown file. A file inside a workspace folder but outside the wiki opens as a page when the command runs while the tree loads, and to the Docs Reader's "This page is not part of the wiki." message afterwards.

The key changes only on a rescan: **Refresh**, a `workspaceWiki` setting change, or a workspace folder being added or removed. A file created since the last scan gets the entries, and a place in the Docs Reader, after **Refresh**.

A second open reveals the existing tab. A new tab opens only on request, from a middle click or the right-click menu.

## Other repositories and folders

**Open Docs Reader for a Repository or Folder…** (`workspace-wiki.openSource`), in the Command Palette, opens the Docs Reader for a public GitHub repository or for a folder that is not in the workspace. The sidebar and the workspace's own Docs Reader stay as they are. The code is in [`src/sources/`](../../src/sources/openSource.ts):

| Module                                                       | Role                                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| [`openSource.ts`](../../src/sources/openSource.ts)           | The command, the recent sources, and one `DocsReaderManager` per open source                                  |
| [`repositorySpec.ts`](../../src/sources/repositorySpec.ts)   | Reads what the user typed as an owner, name, branch or tag, and folder                                        |
| [`githubRequest.ts`](../../src/sources/githubRequest.ts)     | The extension's only network code                                                                             |
| [`githubSource.ts`](../../src/sources/githubSource.ts)       | Lists a repository's files and reads them                                                                     |
| [`folderSource.ts`](../../src/sources/folderSource.ts)       | Lists a folder's files and reads them through `workspace.fs`                                                  |
| [`folderFilter.ts`](../../src/sources/folderFilter.ts)       | Which folders the settings rule out, so they are not listed                                                   |
| [`listedWorkspace.ts`](../../src/sources/listedWorkspace.ts) | Presents a list of files as a `WorkspaceLike`, so the scanner, tree, and Docs Reader read it like a workspace |

- **Repository:** `owner/name`, `owner/name@ref`, `owner/name/folder`, `owner/name@ref/folder`, the `git@github.com:owner/name.git` clone address, or a `github.com` repository, branch, or folder address. The header shows `owner/name@ref`, plus the folder when one was named. When an address fits two branch or tag names, such as `release` and `release/1.0`, the longer one opens, as on github.com. Titles come from file names, since reading front matter would download every document.
- **Folder:** a folder on this computer, or on the SSH, WSL, or dev container machine VS Code is connected to. `isDiskFolder` accepts only the `file` and `vscode-remote` schemes, and no `file` address naming another computer. Symbolic links are skipped. Before each read, the file and every folder above it are checked again, so one replaced by a link since is not followed.

The `workspaceWiki` file discovery, sort, title, and theme settings apply. `docsReader.logo` and `docsReader.customCss` do not, and neither do a repository's `.gitignore` files, since every file listed is a committed one.

The last five sources are kept in the extension's global state on this machine, without Settings Sync, after each opens successfully. **Clear recent sources** in the same list removes them.

### Requests

A repository is not cloned, forked, or saved to disk. The text read for a search is held in memory, at most until the source's last tab closes, which also stops the reads still to start. [`readGithub`](../../src/sources/githubRequest.ts) makes these requests and no others:

| Request                                                                   | When                                                                                                            |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `api.github.com/repos/{owner}/{name}`                                     | Opening a repository, for its current name and default branch                                                   |
| `api.github.com/repos/{owner}/{name}/git/trees/{ref}`                     | Opening it, each **Refresh**, and some setting changes, for the file list                                       |
| `api.github.com/repos/{owner}/{name}/git/matching-refs/{heads or tags}/…` | Opening an address that names a branch or tag and a folder, since a `/` can be part of either                   |
| `raw.githubusercontent.com/{owner}/{name}/{ref}/{path}`                   | Showing a page, loading a page's images after a click, and the first search of a file list, for up to 300 pages |

- Every request is a `GET` without a body, credential, cookie, or referrer. GitHub receives the user's IP address and what the address above names. Private repositories cannot be opened; a clone of one opens as a folder.
- The caller passes the kind of read and its parts, never an address. The parts are checked, and the finished address is checked against the two hosts before it is sent.
- Redirects are refused, so a repository that was renamed has to be opened by its current name.
- A request ends after 30 seconds, including the time VS Code takes to prepare the connection. A file is read up to 10 MB, and a listing up to 20 MB.
- When GitHub cuts a listing short, the folders are listed one by one, up to about 30 requests, and the user is told if some are still missing. GitHub's limit for requests made without signing in is reported with the time it ends.
- [`eslint.config.mjs`](../../eslint.config.mjs) bans `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, and `sendBeacon` in every other source file.

The repository's details and its file list are requested at the same time. A notification shows what is being read, with the number of files found so far when folders are listed one by one. **Cancel** ends the open requests and sends no more. Nothing opens after a cancel, or when `workspaceWiki.docsReader.openOtherSources` is turned off meanwhile.

A dialog names a typed repository before the first request. The command ignores its arguments, so nothing but the user's own choice decides what opens. Turning `workspaceWiki.docsReader.openOtherSources` off hides the command, closes the open sources, and makes `readGithub` refuse every request.

### Pages from another source

Their content is not the user's own, so it is held to stricter rules than the workspace's:

| Content                                                     | Workspace                  | Repository or other folder                                                        |
| ----------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------- |
| Images in the wiki's own folders                            | Load                       | A placeholder each, until **Load media** in the page's one warning bar is clicked |
| Images on other sites                                       | `https:` ones load         | Never load                                                                        |
| Video and audio                                             | Blocked by the page policy | A placeholder that cannot be loaded                                               |
| Links to a page of the same wiki                            | Open in the Docs Reader    | Open in the Docs Reader                                                           |
| Every other link, and the buttons that open the source file | Open                       | Ask first: "This link may be dangerous", with the site and the address that opens |

- **Load media** covers one page, for as long as the tab is open. The webview asks for at most 100 images, and the host reads each one, checks that it is inside the source and has an image's file extension, and sends its bytes, which the webview shows as a `blob:` image.
- `img-src` in the page's Content Security Policy is `blob:` alone, so an image, embedded `data:` image, or stylesheet background a document writes cannot load. `localResourceRoots` holds only `dist/webview`, not the folder shown.
- On top of what is removed from every page, the sanitizer removes `source`, `track`, `dialog`, and SVG image elements, and the `style`, `srcset`, `poster`, `background`, `popover`, and `xlink:href` attributes. It keeps the text alignment of table cells.
- A link's `href` is replaced with `#` and shown as its title. The host resolves it and asks in [`linkWarning.ts`](../../src/docsReader/linkWarning.ts), for clicks and right-click commands alike. The dialog shows the parsed address, without a user name or password, so a look-alike domain appears in its encoded form. The address shown is the one opened: VS Code decodes a `Uri` as it opens it, so [`openExternal`](../../src/docsReader/readerPanel.ts) passes a web address on as text.
- A repository's files open on `github.com`, so its pages have **View on GitHub** in place of **Open preview** and **Edit source**.

## Loading

The page shows first, and the navigation fills in around it.

1. The tab opens on the file the command named. With no file named, a single-folder workspace with one top-level README shows it as the home page, unless `supportedExtensions` and `includeGlobs` leave it out or `excludeGlobs` matches it. An extensionless `README` counts when a Markdown extension is supported. Any other home page waits for the tree. A README that `.gitignore` excludes shows only until the tree is complete.
2. `WikiTreeSource` scans the workspace once for the sidebar and every Docs Reader tab. The navigation shows "Loading pages…" until the tree is complete.
3. [`loadWikiTree`](../../src/tree/loadWikiTree.ts) reads front matter sixteen files at a time: the folder of the page being opened, then READMEs, then the rest from the shallowest folder down. It publishes the tree after 50 documents, then each time that number doubles. A page opened between batches has its folder in the next one. Documents and folders never change order between batches, and the navigation keeps the current page, focus, and scroll position. The tree of another repository or folder is published once, complete.
4. When the tree is complete, the search index is built, except for a repository, whose pages are read on its first search. A search made earlier says the index is still being built, then shows its results.

The workspace's tree stays loaded after the last tab closes, so opening the Docs Reader again does not scan. A refresh during a load drops the older load's batches. An open page stays as it is during a refresh, and is rendered again once the new tree is complete. After several refreshes in one load, the page is rendered again once.

A load that fails shows an error message, and the next request for the tree scans again. A page requested or saved while the tree cannot load shows the reason in its place.

The **Workspace Wiki** output channel records the time taken to list another repository or folder, send the page a tab opens on, find the documents, load the tree, and read the documents for search. It also records why opening another repository or folder failed.

Times on a generated monorepo of 50,000 files and 2,000 documents (Apple M5 Pro, VS Code 1.151.1, median of fourteen runs), against scanning and building the tree in a single pass before showing anything:

| Step                         | Single pass | Batches |
| ---------------------------- | ----------- | ------- |
| Home page visible            | 686 ms      | 294 ms  |
| Nested page visible          | 656 ms      | 249 ms  |
| Second open, page visible    | 633 ms      | 60 ms   |
| Full tree loaded             | 623 ms      | 410 ms  |
| Longest extension host stall | 208 ms      | 38 ms   |

## Page kinds

[`classifyFile`](../../src/docsReader/pageContent.ts) decides how a file is shown from its name:

| Kind       | Files                                                                     | Shown as                                                                  |
| ---------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `markdown` | `.md`, `.markdown`, `.mdx`, `.qmd`, `.rmd`, extensionless `README`        | Rendered Markdown, front matter removed, Mermaid fences drawn as diagrams |
| `html`     | `.html`, `.htm`, `.xhtml`                                                 | The document body, sanitized                                              |
| `image`    | `.png`, `.jpg`, `.jpeg`, `.gif`, `.svg`, `.webp`, `.bmp`, `.ico`, `.avif` | The image                                                                 |
| `binary`   | `.pdf`, Office, archive, media, and font formats                          | A note offering **Open preview** and **Edit source**                      |
| `code`     | Everything else, such as `.txt`, `doc.go`, `.ts`, `.json`                 | Highlighted source, by the file's extension                               |

A file classified as text that holds a NUL byte in its first 8,000 bytes is shown as binary. Only the first 1 MB of a text file is rendered, with a note saying so.

The workspace's images are not read by the host: the page carries `fileSrc`, the image's webview URI, and the webview loads it.

A document whose first element is an `<h1>` keeps it as the page title. Otherwise the Docs Reader shows the tree's title.

## Interactions

| Action                                            | Result                                                                                                                                                                                                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Click a navigation entry or page link             | Shows the page in this tab                                                                                                                                                                                                    |
| Middle click, or Ctrl/Cmd+click, on a page        | Opens it in a new Docs Reader tab                                                                                                                                                                                             |
| Double click a navigation entry                   | Opens the source file in the text editor, as a double click in the sidebar does                                                                                                                                               |
| **Open preview** / **Edit source**                | Opens the source file with `openWith` / in the text editor                                                                                                                                                                    |
| Click an external link (VS Code's own handling)   | Opens it in the default browser (`env.openExternal`)                                                                                                                                                                          |
| Middle click an external link                     | Opens it in a new tab of VS Code's integrated browser (`workbench.action.browser.open`); where VS Code has no integrated browser, in the Simple Browser (`simpleBrowser.api.open`); where it has neither, the default browser |
| Click a link to a workspace file outside the wiki | Opens the file in its editor                                                                                                                                                                                                  |
| Right click a page or link                        | VS Code's menu with the commands below                                                                                                                                                                                        |
| `/` or Ctrl/Cmd+K                                 | Focuses search; `workspaceWiki.docsReader.searchShortcut` turns `/` off                                                                                                                                                       |
| Alt+Left / Alt+Right                              | Back / forward. On macOS, Option+Arrow moves by a word while typing in the search box                                                                                                                                         |

The right-click menu is contributed to `webview/context` in [`package.json`](../../package.json). Each element carries a `data-vscode-context` naming either a page (`webviewSection: "doc"`) or an external link (`webviewSection: "external"`):

- On a page: **Open in New Tab**, **Open to the Side**, **Open Original File**, **Edit Source**, **Copy Relative Path**.
- On an external link: **Open in Default Browser**, **Open in Integrated Browser**, **Copy Link Address**.

A link written in a page carries its raw `href` and the page it is on, and the command resolves it with the same [`resolveDocLink`](../../src/docsReader/links.ts) a click uses.

## Accessibility

The Docs Reader targets [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA. [`accessibility.cy.ts`](../../cypress/e2e/accessibility.cy.ts) and, for colour theme changes, [`branding-themes.cy.ts`](../../cypress/e2e/branding-themes.cy.ts) test the behaviours below. [`theme-vision.cy.ts`](../../cypress/e2e/theme-vision.cy.ts) measures the contrast of every theme.

- **Focus:** when what holds the focus is replaced, the focus moves to the title of what replaces it. A link to a heading moves it to that heading. Choosing a page or a search from the search box moves it to the title of what opens. [`moveFocus`](../../src/docsReader/webview/dom.ts) does nothing while the reader is typing elsewhere in VS Code, so a save beside the Docs Reader leaves the focus in the editor.
- **Tab stops:** **Skip to content** is the first one. A code block or table is one only while it scrolls sideways, and a diagram only when it holds a link.
- **Announcements:** one `role="status"` element says the page shown, the number of search results, and a page or image that could not be shown.
- **Contrast:** text reaches 4.5:1, and focus rings, the edge of the search field, icons, and marks reach 3:1. The `vscode` theme mixes the text colour into muted text, links, focus rings, the edge of the search field, and two syntax colours, because VS Code's default themes define some of those below these limits.
- **Colour vision:** the current page has a bar beside it, the heading being read is bold, the selected suggestion is outlined, and search matches and links in text are underlined, so none relies on colour alone. `paper`, `slate`, and `lagoon` also reach the contrast above with protanopia, deuteranopia, tritanopia, and achromatopsia simulated. WCAG sets no such limit, and the colours VS Code supplies are held only to the contrast above.
- **Zoom and narrow windows:** at 1100px and below, the outline moves above the page and stays closed until opened. At 760px and below, the navigation opens from a button.
- **Display settings:** forced colours keep the marks for the current page, the selected suggestion, and external links. Reduced motion, from the operating system or from VS Code's `workbench.reduceMotion`, stops transitions and animated diagrams.
- **Colour theme changes:** the Docs Reader follows a VS Code theme change while it is open and draws the page's diagrams again in place when it switches between light and dark. The page itself is not rendered again, so the focus and scroll position stay.

Skipped heading levels and missing image descriptions in a document are shown as written.

## Links

[`resolveDocLink`](../../src/docsReader/links.ts) resolves a relative path against the page's folder and a leading `/` against its workspace folder, or the top of the repository when only a folder of it is shown. A link to a folder lands on its README, else its index file. Only `uri.path` is rewritten, so links keep working on `vscode-vfs://` and other virtual file systems.

Relative image paths resolve in the webview against `resourceBase`, the webview URI of the page's folder, and `/`-rooted paths against `rootBase`, its workspace folder. Every candidate of an `img` or `source` `srcset` is resolved the same way, since the browser picks among them on its own.

Headings get GitHub-style ids. Every id handed out on a page is remembered, generated suffixes included, so `Usage`, `Usage`, and `Usage-1` get `usage`, `usage-1`, and `usage-1-1`, and each outline link reaches its own heading.

## Search

Typing in the search box suggests pages by title and path from the tree already in the webview. Enter opens the results page, which asks the host to search the text of every page.

[`SearchIndex`](../../src/docsReader/search.ts) reads the documents once the tree is loaded, sixteen at a time, and keeps their plain text until the Docs Reader refreshes or the last tab closes. It reads whole files, not the first megabyte a page renders, so a term near the end of a large file still matches; a saved document is re-read on its own. The results say how many pages were searched by title and path only, because they could not be read or are past the 300 read for a repository. [`searchDocs`](../../src/docsReader/searchDocs.ts) requires every term, case-insensitively, in the title, path, or text. It matches the text as written, with a case-insensitive pattern per term, so neither the index nor a search holds a lowercase copy of it. Each term scores 20 for a title hit, 20 more for a title that is exactly the term, 5 for a path hit, and 1 per body occurrence up to 10. Results carry plain text and match offsets; the webview builds the highlighting with `textContent` and `<mark>`, so result text is never parsed as HTML.

## Branding and themes

[`findReaderBranding`](../../src/docsReader/branding.ts) picks two images: a logo for the header and an icon for the tab.

- `workspaceWiki.docsReader.logo` is used when that file can be read: always as the logo, and as the tab icon when its format is one a tab can show.
- Otherwise the workspace is searched for files named `favicon`, `logo`, `icon`, or `apple-touch-icon`, with or without a suffix such as `-32x32` or `@2x`, at most three folders deep. Dependency and build folders, dot-folders other than `.github` (such as `.next`), and `excludeGlobs` are skipped.
- Candidates rank favicon over logo over icon over apple-touch-icon, the exact name over a suffixed one, then by format, then the shallowest path.
- The logo accepts `.svg`, `.png`, `.ico`, `.webp`, `.jpg`, `.jpeg`, and `.gif`. The tab icon accepts the same without `.ico`: desktop VS Code serves a workspace file to its own interface only with `.svg`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.bmp`, or `.webp` (`validExtensions` in VS Code's `protocolMainService.ts`). A workspace whose favicon is `favicon.ico` therefore shows it in the header and, if it also has one, a PNG favicon on the tab.
- With no usable tab icon, or on a scheme other than `file` or `vscode-remote`, the tab shows the Workspace Wiki icon: [`media/icon-light.svg`](../../media/icon-light.svg) in light themes and [`media/icon-dark.svg`](../../media/icon-dark.svg) in dark ones.

`workspaceWiki.docsReader.theme` picks the palette: `vscode` maps every colour to the active VS Code theme; `paper`, `slate`, and `lagoon` are fixed light, dark, and teal-header palettes. High-contrast VS Code themes always use `vscode`.

`workspaceWiki.docsReader.customCss` loads stylesheets after the theme. Theme selectors use `:where()`, so a rule on `.wiki` in a custom stylesheet overrides them:

```css
.wiki {
	--wiki-accent: #8a3ffc;
	--wiki-content-width: 52rem;
	--wiki-font-body: 'IBM Plex Sans', system-ui, sans-serif;
}
```

The variables are `--wiki-bg`, `--wiki-fg`, `--wiki-muted`, `--wiki-border`, `--wiki-accent`, `--wiki-header-bg`, `--wiki-header-fg`, `--wiki-nav-bg`, `--wiki-code-bg`, `--wiki-font-body`, `--wiki-font-code`, `--wiki-content-width`, `--wiki-nav-width`, and `--wiki-toc-width`, among others listed at the top of [`reader.css`](../../src/docsReader/webview/reader.css).

## Security

Page content comes from the workspace and is not trusted, so the webview is treated as untrusted too: every URI it names is checked by the host before the host acts on it.

- The webview's Content Security Policy allows scripts only with a per-load nonce; images from the extension, the workspace, `https:`, and `data:`; styles from the extension and inline (Mermaid writes inline styles into its diagrams); and no `fetch` or other connections, `<base>` address, or form submission.
- Stylesheets in `workspaceWiki.docsReader.customCss` load only once the workspace is trusted; see [Untrusted Workspaces](./settings.md#untrusted-workspaces).
- `localResourceRoots` is the extension's `dist/webview` and `media` folders plus the workspace folders.
- [Pages from another source](#pages-from-another-source) have a narrower policy and further checks.
- Markdown and HTML pass through DOMPurify, which removes scripts, event handlers, and `javascript:` URLs; `<style>`, `<form>`, `<iframe>`, `<object>`, `<embed>`, `<base>`, `<meta>`, `<link>`, `<map>`, and `<area>` are removed as well. Every `data-*` attribute a document writes is removed, so a page cannot set the `data-vscode-context` a right-click command acts on or the `data-uri` a click follows.
- A diagram can write CSS, through its theme, its classes, or a label. [`mermaid.ts`](../../src/docsReader/webview/mermaid.ts) runs Mermaid in a hidden frame and shows each drawing in a sandboxed frame that cannot run scripts, so that CSS cannot match the local paths in the page's links and send them to a website.
- Mermaid runs with `securityLevel: 'strict'`, and a diagram cannot set `themeCSS`, `fontFamily`, `altFontFamily`, or `dompurifyConfig`.
- The host type-checks every webview message with `parseViewMessage` and every right-click context with `parseReaderContext`, both in [`messages.ts`](../../src/docsReader/messages.ts).
- [`DocsReaderManager`](../../src/docsReader/readerPanel.ts) serves two kinds of page: those in the wiki tree, and those inside a workspace folder that a command or the README lookup opened while the tree was loading, until a refresh has reloaded the tree. A URI the webview names is added to them only when it is already in the part of the tree loaded so far.
- Links are followed only from a served page, and right-clicks on a page act only on a served page. A link to any other file opens only when the file is inside a workspace folder after `.` and `..` segments resolve.
- External links open only for `http`, `https`, `mailto`, `tel`, and `ftp`.
- **Copy Link Address** leaves out tabs and line breaks, since a terminal runs each line pasted into it.
- The page stops a link's click from reaching the window, where VS Code's own handler would open the link again without these checks.

## Keeping current

- A `workspaceWiki` setting change, a workspace folder being added or removed, trust being granted, or the **Refresh** command calls `DocsReaderManager.refresh`, which reloads the tree, logo, and settings into every tab. Open sources reload too: a folder is listed again each time, a repository on **Refresh**. A setting change lists a repository again only when it was listed folder by folder and the setting now shows a folder that was left out.
- Saving a document re-reads its search text and re-renders it in any tab showing it.
- A tab's history and expanded folders are saved with the webview's `setState`, so a tab moved to the background and back returns to the same page. At most 50 routes are saved, always including the current one.

## Message flow

```mermaid
sequenceDiagram
    accTitle: Docs Reader message flow
    accDescr: Shows the webview asking the host for its settings and tree on load, the host answering with settings and the tree loaded so far, a page request answered with page data, the rest of the tree arriving in batches, and a search answered with ranked results.
    participant View as Webview (app.ts)
    participant Host as DocsReaderTab
    participant Manager as DocsReaderManager
    participant FS as workspace.fs

    View->>Host: ready
    Host->>Manager: treeState(), readerInfo()
    Host-->>View: init {reader, tree, complete, home, route}
    View->>Host: navigate {uri}
    Host->>FS: loadPageContent(uri)
    Host-->>View: page {kind, content, resourceBase}
    Manager-->>View: reader {logoSrc}
    loop until complete
        Manager->>FS: read the next batch's front matter
        Manager-->>View: tree {tree, complete}
    end
    Manager->>FS: read each document once for search
    View->>Host: search {query}
    opt search index not built
        Host-->>View: searchPending {query}
    end
    Host->>Manager: search(query)
    Host-->>View: searchResults {results}
```

## Testing

- Jest covers the host modules and the webview modules beside each file, for example [`readerPanel.test.ts`](../../src/docsReader/readerPanel.test.ts), [`readerTab.test.ts`](../../src/docsReader/readerTab.test.ts), and [`app.test.ts`](../../src/docsReader/webview/app.test.ts). Shared setup lives in [`src/test/reader.ts`](../../src/test/reader.ts) for the host and [`src/test/browserApis.ts`](../../src/test/browserApis.ts) for the webview.
- [`extension.e2e.test.ts`](../../src/extension.e2e.test.ts) and the [web suite](../../src/test/web/index.ts) open the Docs Reader in desktop VS Code and in the browser host.
- Cypress drives the webview and its host through a standalone harness; see [Testing](../usage/testing.md#docs-reader-webview-tests-cypress).
