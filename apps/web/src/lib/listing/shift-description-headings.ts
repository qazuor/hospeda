/**
 * @file shift-description-headings.ts
 * @description Render-time heading shift for the owner-written description of a listing
 * detail page. The block sits under the page's `<h2>` «Sobre {name}», so an owner's `# x`
 * must not become a second `<h1>`. Stored content and the sanitizer are untouched.
 */

/** Rendered level for each authored level: h1 and h2 become h3, the rest go one down. */
const SHIFTED_LEVEL: Readonly<Record<string, string>> = {
    '1': '3',
    '2': '3',
    '3': '4',
    '4': '5',
    '5': '6',
    '6': '6'
};

/**
 * Lowers every heading of an already sanitized description.
 *
 * @param input.html - Sanitized HTML (tag text inside attributes and code is escaped).
 * @returns The same HTML with its heading levels shifted.
 */
export function shiftDescriptionHeadings({ html }: { readonly html: string }): string {
    return html.replace(
        /<(\/?)h([1-6])(?=[\s/>])/gi,
        (_match, slash: string, level: string) => `<${slash}h${SHIFTED_LEVEL[level]}`
    );
}
