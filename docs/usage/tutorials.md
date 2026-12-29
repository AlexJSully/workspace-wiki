# Tutorials

This section provides step-by-step tutorials for using the Workspace Wiki extension, with practical examples and screenshots.

See the [Usage Guide](./index.md) for more details.

## Tutorial 1: Browsing Documentation

1. Open your project in VS Code.
2. Click the "Workspace Wiki" view in the Explorer sidebar.
3. Expand folders to see all documentation files.
4. Single-click a file to preview it.
5. Double-click to open in the editor.

## Tutorial 2: Customizing Settings

1. Open Command Palette and search for `Workspace Wiki` settings.
2. Change supported file extensions or exclude patterns.
3. Observe the tree updating to reflect your changes.

## Tutorial 3: Reading Your Docs in the Docs Reader

1. Click the book icon in the "Workspace Wiki" view's title bar, or run **Workspace Wiki: Open Docs Reader** from the Command Palette. The Docs Reader opens on your top-level README.
2. Pick a page in the navigation on the left. The outline on the right lists its headings.
3. Type in the search box (press `/` to jump there). Pick a suggested page, or press Enter to search the text of every page.
4. Middle-click a page to open it in a new tab, or right-click it for **Open to the Side**, **Open Original File**, and **Edit Source**.
5. Click **Edit source** under the title, or double-click the page in the navigation, to edit its file.
6. Click a web link to open it in your browser; middle-click it to open it in a new tab of VS Code's integrated browser.

To open a particular file in the Docs Reader, right-click it in the sidebar, the Explorer, or its editor tab and choose **Open in Docs Reader**.

## Tutorial 4: Reading Another Repository or Folder

1. Run **Workspace Wiki: Open Docs Reader for a Repository or Folder…** from the Command Palette.
2. Choose **GitHub repository…** and enter `owner/name` or the address of a public repository, branch, or folder. Confirm the repository named in the dialog. For a folder, choose **Folder on disk…** instead.
3. Images are not loaded at first. Click **Load media** at the top of a page to load that page's images.
4. A link that leaves the wiki shows its address and asks before it opens.

## Tutorial 5: Styling the Docs Reader

1. Set `workspaceWiki.docsReader.theme` to `paper`, `slate`, or `lagoon`, or leave it at `vscode` to follow your colour theme.
2. To brand the Docs Reader, point `workspaceWiki.docsReader.logo` at an image in your workspace. Without it, the Docs Reader uses a `favicon` or `logo` file it finds, and shows it on the tab too when it is an SVG or PNG.
3. For your own look, add a stylesheet to the workspace, for example `docs/wiki.css`:

    ```css
    .wiki {
    	--wiki-accent: #8a3ffc;
    	--wiki-content-width: 52rem;
    }
    ```

4. List it in `workspaceWiki.docsReader.customCss`:

    ```json
    {
    	"workspaceWiki.docsReader.customCss": ["docs/wiki.css"]
    }
    ```

The [Docs Reader architecture page](../architecture/docs-reader.md#branding-and-themes) lists every variable.
