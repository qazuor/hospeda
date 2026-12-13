import { marked } from 'marked';

/** Compile curated Markdown; callers must sanitize the returned HTML for their target. */
export function compileMarkdown({ markdown }: Readonly<{ markdown: string }>): string {
    return marked.parse(markdown, { async: false });
}
