/** Markdown with code in every syntax token colour, with a line and a table wide enough to scroll. */
export const EVERY_TOKEN = `# Tokens

\`\`\`ts
/** A comment. */
export class Scanner extends Base<string> { private limit: number = 42; scan(root: string): string[] { return [root, 'found', this.limit.toString()]; } }
\`\`\`

\`\`\`css
.wiki #app { color: #ffffff; margin: 2px; }
\`\`\`

\`\`\`html
<a href="index.html">Home</a>
\`\`\`

\`\`\`diff
- removed
+ added
\`\`\`

| ${Array.from({ length: 12 }, (_, index) => `Column heading ${index}`).join(' | ')} |
| ${Array.from({ length: 12 }, () => '---').join(' | ')} |
| ${Array.from({ length: 12 }, () => 'Cell').join(' | ')} |
`;
