/**
 * One-off codemod (HOS-2804 / T-3.6): removes the silent DB skip from the
 * service-core integration tests. After it runs, `requireServiceTestDb()` (called
 * from the integration setup file) is the single place that decides what happens
 * when the test database variable is missing, and it throws.
 *
 * Handled shapes:
 *  - `it|describe|test.skipIf(!isServiceTestDbAvailable())(` and its `.each` forms
 *  - `const <alias> = [!]isServiceTestDbAvailable();` followed by `.skipIf(<alias>)`
 *    / `.skipIf(!<alias>)` and `if (<alias-says-no-db>) return;` early exits
 *  - `const run = it.skipIf(!isServiceTestDbAvailable());` (`run(` becomes `it(`)
 *  - `if (<alias-says-db>) <stmt>;` guards (the statement is kept)
 *  - the now unused `isServiceTestDbAvailable` import specifier
 *
 * Usage: `tsx scripts/codemods/remove-db-skipif.ts <directory>`.
 * Files with a shape it cannot rewrite are reported and left with the call in place.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FN = 'isServiceTestDbAvailable';

/** Result of rewriting one source text. */
interface RewriteResult {
    readonly source: string;
    readonly changed: boolean;
}

/**
 * Rewrites one test file.
 *
 * @param params - The file text.
 * @returns The new text and whether it changed.
 */
export function rewriteSource({ source }: { readonly source: string }): RewriteResult {
    if (!source.includes(FN)) return { source, changed: false };
    let out = source;

    // Aliases: `positive` means the alias is true when the DB IS available.
    const positive = new Set<string>();
    const negative = new Set<string>();
    for (const m of out.matchAll(new RegExp(`^const (\\w+) = (!?)${FN}\\(\\);?\\s*\\n`, 'gm'))) {
        (m[2] === '!' ? negative : positive).add(m[1] as string);
    }
    out = out.replace(new RegExp(`^const \\w+ = !?${FN}\\(\\);?[ \\t]*\\n`, 'gm'), '');

    // `const run = it.skipIf(!isServiceTestDbAvailable());` then `run(` / `run.each(`
    const runAlias = out.match(
        new RegExp(`^const (\\w+) = (it|test)\\.skipIf\\(!${FN}\\(\\)\\);?[ \\t]*\\n`, 'm')
    );
    if (runAlias) {
        out = out.replace(runAlias[0], '');
        out = out.replace(new RegExp(`\\b${runAlias[1]}(?=[.(])`, 'g'), runAlias[2] as string);
    }

    // Direct skipIf calls.
    out = out.replace(new RegExp(`\\.skipIf\\(!${FN}\\(\\)\\)`, 'g'), '');
    for (const name of negative) {
        out = out.replace(new RegExp(`\\.skipIf\\(${name}\\)`, 'g'), '');
        out = out.replace(new RegExp(`^[ \\t]*if \\(${name}\\) return;[ \\t]*\\n`, 'gm'), '');
    }
    for (const name of positive) {
        out = out.replace(new RegExp(`\\.skipIf\\(!${name}\\)`, 'g'), '');
        out = out.replace(new RegExp(`^[ \\t]*if \\(!${name}\\) return;[ \\t]*\\n`, 'gm'), '');
        // `if (!alias || cond) return;` -> `if (cond) return;` is wrong polarity-wise:
        // `!alias` is always false now, so the remaining condition is `cond`.
        out = out.replace(new RegExp(`if \\(!${name} \\|\\| `, 'g'), 'if (');
        // `if (alias) stmt;` -> `stmt;`
        out = out.replace(new RegExp(`^([ \\t]*)if \\(${name}\\) (.+;)[ \\t]*$`, 'gm'), '$1$2');
    }

    // Import specifier.
    out = out.replace(new RegExp(`,\\s*${FN}\\b`, 'g'), '');
    out = out.replace(new RegExp(`\\b${FN}\\s*,\\s*`, 'g'), '');
    out = out.replace(new RegExp(`\\{\\s*${FN}\\s*\\}`, 'g'), '{}');
    // `import {} from '...'` left behind by a sole specifier.
    out = out.replace(/^import \{\s*\} from '[^']+';?\s*\n/gm, '');

    return { source: out, changed: out !== source };
}

function* walk(dir: string): Generator<string> {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) yield* walk(full);
        else if (full.endsWith('.ts') || full.endsWith('.tsx')) yield full;
    }
}

function main(): void {
    const root = process.argv[2];
    if (!root) throw new Error('Usage: tsx scripts/codemods/remove-db-skipif.ts <directory>');
    let changed = 0;
    const leftovers: string[] = [];
    for (const file of walk(root)) {
        if (file.endsWith('/helpers.ts')) continue;
        const before = readFileSync(file, 'utf8');
        const result = rewriteSource({ source: before });
        if (result.changed) {
            writeFileSync(file, result.source);
            changed++;
        }
        if (result.source.includes(FN)) leftovers.push(file);
    }
    console.info(`rewrote ${changed} files`);
    for (const f of leftovers) console.info(`LEFTOVER ${f}`);
}

if (process.argv[1]?.endsWith('remove-db-skipif.ts')) main();
