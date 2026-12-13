/**
 * @file glob.ts
 * @description The glob matcher of the pre-commit runner (HOS-2808, HOS-2799 T-7.1).
 * No dependency: `node:path` `matchesGlob` skips dot-directories with no way to opt in,
 * and the repository CI guards walk them (`apps/admin/.storybook/...`).
 *
 * Supported syntax, over repo-relative `/`-separated paths:
 * - `*` any run of characters except `/`;
 * - `?` one character except `/`;
 * - `**` any run of characters including `/`; `**\/` also matches zero directories;
 * - `{a,b}` alternation (not nested).
 *
 * Every other character is literal. Dots are not special: `**` crosses `.storybook/`.
 */

const REGEX_SPECIAL = /[.+^$()|[\]\\]/;

/** Compiled globs, so matching a whole `git ls-files` listing compiles each glob once. */
const COMPILED = new Map<string, RegExp>();

/**
 * Converts one glob to an anchored regular expression.
 *
 * @param input.glob - The glob
 * @returns A regex that matches the whole path
 */
export function globToRegExp({ glob }: { readonly glob: string }): RegExp {
    const cached = COMPILED.get(glob);
    if (cached) return cached;
    let out = '';
    let inBrace = false;
    for (let i = 0; i < glob.length; i += 1) {
        const ch = glob[i];
        if (ch === '*') {
            if (glob[i + 1] === '*') {
                if (glob[i + 2] === '/') {
                    out += '(?:.*/)?';
                    i += 2;
                } else {
                    out += '.*';
                    i += 1;
                }
            } else {
                out += '[^/]*';
            }
        } else if (ch === '?') {
            out += '[^/]';
        } else if (ch === '{' && !inBrace) {
            inBrace = true;
            out += '(?:';
        } else if (ch === '}' && inBrace) {
            inBrace = false;
            out += ')';
        } else if (ch === ',' && inBrace) {
            out += '|';
        } else {
            out += REGEX_SPECIAL.test(ch) ? `\\${ch}` : ch;
        }
    }
    if (inBrace) throw new Error(`glob has an unclosed "{": ${glob}`);
    const regex = new RegExp(`^${out}$`);
    COMPILED.set(glob, regex);
    return regex;
}

/**
 * True when the path matches at least one of the globs.
 *
 * @param input.path - Repo-relative path
 * @param input.globs - Globs to try
 */
export function matchesAnyGlob({
    path,
    globs
}: {
    readonly path: string;
    readonly globs: readonly string[];
}): boolean {
    return globs.some((glob) => globToRegExp({ glob }).test(path));
}
