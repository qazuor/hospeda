/**
 * @file astro-jsx-props-detector.ts
 * @description Detector behind the `astro-no-jsx-props-to-react` guard (HOS-2749).
 *
 * JSX written inside a `.astro` file is NOT a React element: Astro compiles it
 * into its own template object. Handed to a React component as a prop
 * (`icon={<Icon />}`), React cannot paint it and the SSR answers 500
 * ("Objects are not valid as a React child"). Neither `tsc` nor the unit tests
 * see it, because the failing branch (an empty state, a refusal) only runs for
 * some data.
 *
 * Design choices that close the easy escapes:
 * - A tag counts as a React component unless it is provably an Astro one: any
 *   PascalCase tag NOT imported from a `.astro` file or an `astro` package.
 *   Barrel imports, `.client`, extensionless and locally-defined tags are all
 *   treated as React. Nothing is an allow-list.
 * - Every attribute expression is scanned, multi-line, nested in ternaries,
 *   `&&`, `.map(...)` or parentheses, and `{...spread}` too.
 * - A frontmatter const holding JSX (`const icon = <X />`) that reaches a React
 *   prop by name is flagged.
 */

/** One offending prop. */
export interface JsxPropViolation {
    /** The React component receiving the element. */
    readonly component: string;
    /** The prop name (`...` for a spread). */
    readonly prop: string;
    /** 1-based line of the prop in the file. */
    readonly line: number;
}

const JSX_START = /(^|[\s(,?:=&|!{[>;])<(?:[A-Za-z][\w.:-]*|>)/;

/** Removes string literals (keeping `${}` contents of template literals). */
function stripStrings({ source }: { readonly source: string }): string {
    let out = '';
    let i = 0;
    while (i < source.length) {
        const ch = source[i] as string;
        if (ch === "'" || ch === '"') {
            i += 1;
            while (i < source.length && source[i] !== ch) i += source[i] === '\\' ? 2 : 1;
            i += 1;
            out += '""';
        } else if (ch === '`') {
            i += 1;
            out += ' ';
            while (i < source.length && source[i] !== '`') {
                if (source[i] === '\\') {
                    i += 2;
                } else if (source[i] === '$' && source[i + 1] === '{') {
                    let depth = 1;
                    i += 2;
                    const start = i;
                    while (i < source.length && depth > 0) {
                        if (source[i] === '{') depth += 1;
                        if (source[i] === '}') depth -= 1;
                        i += 1;
                    }
                    out += ` ${stripStrings({ source: source.slice(start, i - 1) })} `;
                } else {
                    i += 1;
                }
            }
            i += 1;
        } else {
            out += ch;
            i += 1;
        }
    }
    return out;
}

/** True when an expression contains a JSX element. */
export function containsJsx({ expression }: { readonly expression: string }): boolean {
    return JSX_START.test(stripStrings({ source: expression }));
}

/** Splits an `.astro` file into frontmatter and template. */
function splitAstro({ source }: { readonly source: string }): {
    readonly frontmatter: string;
    readonly template: string;
    readonly templateOffset: number;
} {
    const m = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(source);
    if (!m) return { frontmatter: '', template: source, templateOffset: 0 };
    const end = m[0].length;
    return { frontmatter: m[1] ?? '', template: source.slice(end), templateOffset: end };
}

/** Names imported from something that is not provably an Astro component. */
function collectNonAstroNames({ frontmatter }: { readonly frontmatter: string }): {
    readonly astro: Set<string>;
} {
    const astro = new Set<string>(['Fragment']);
    const re = /import\s+(?!type\b)([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;
    for (const m of frontmatter.matchAll(re)) {
        const clause = m[1] ?? '';
        const from = m[2] ?? '';
        const isAstro = from.endsWith('.astro') || from === 'astro' || from.startsWith('astro:');
        if (!isAstro) continue;
        for (const id of clause.match(/[A-Za-z_$][\w$]*/g) ?? []) {
            if (id !== 'as') astro.add(id);
        }
    }
    return { astro };
}

/** Blanks `<style>`, `<script>` and HTML comments, keeping offsets stable. */
function blankNonMarkup({ template }: { readonly template: string }): string {
    return template.replace(
        /<!--[\s\S]*?-->|<style\b[\s\S]*?<\/style\b[^>]*>|<script\b[\s\S]*?<\/script\b[^>]*>/gi,
        (s) => s.replace(/[^\n]/g, ' ')
    );
}

/**
 * Finds every JSX element passed as a prop to a (possibly) React component.
 *
 * @param params.source - Full text of an `.astro` file.
 * @returns The violations, empty when the file is clean.
 */
export function findJsxPropsToReact({
    source
}: {
    readonly source: string;
}): readonly JsxPropViolation[] {
    const { frontmatter, template, templateOffset } = splitAstro({ source });
    const { astro } = collectNonAstroNames({ frontmatter });
    const jsxVars = [
        ...stripStrings({ source: frontmatter }).matchAll(
            /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=\n]+)?=\s*\(?\s*<(?:[A-Za-z]|>)/g
        )
    ].map((m) => m[1] as string);
    const markup = blankNonMarkup({ template });
    const violations: JsxPropViolation[] = [];
    const tagRe = /<([A-Z][\w.]*)(?=[\s/>])/g;
    for (const tag of markup.matchAll(tagRe)) {
        const component = tag[1] as string;
        if (astro.has(component.split('.')[0] as string)) continue;
        let i = (tag.index ?? 0) + tag[0].length;
        while (i < markup.length) {
            const ch = markup[i] as string;
            if (ch === '>' || (ch === '/' && markup[i + 1] === '>')) break;
            if (/\s/.test(ch)) {
                i += 1;
                continue;
            }
            const attrStart = i;
            let prop = '';
            if (ch === '{') {
                prop = '...';
            } else {
                while (i < markup.length && !/[\s=/>]/.test(markup[i] as string)) i += 1;
                prop = markup.slice(attrStart, i);
                if (markup[i] !== '=') continue;
                i += 1;
            }
            const vch = markup[i] as string;
            if (vch === '"' || vch === "'") {
                i += 1;
                while (i < markup.length && markup[i] !== vch) i += 1;
                i += 1;
                continue;
            }
            if (vch !== '{') {
                while (i < markup.length && !/[\s>]/.test(markup[i] as string)) i += 1;
                continue;
            }
            const exprStart = i + 1;
            let depth = 0;
            let quote = '';
            while (i < markup.length) {
                const c = markup[i] as string;
                if (quote) {
                    if (c === '\\') i += 1;
                    else if (c === quote) quote = '';
                } else if (c === '"' || c === "'" || c === '`') quote = c;
                else if (c === '{') depth += 1;
                else if (c === '}') {
                    depth -= 1;
                    if (depth === 0) break;
                }
                i += 1;
            }
            const expression = markup.slice(exprStart, i);
            i += 1;
            const viaVar = jsxVars.some((v) =>
                new RegExp(`(^|[^\\w$.])${v}(?![\\w$])`).test(expression)
            );
            if (containsJsx({ expression }) || viaVar) {
                const line = source.slice(0, templateOffset + attrStart).split('\n').length;
                violations.push({ component, prop, line });
            }
        }
    }
    return violations;
}
