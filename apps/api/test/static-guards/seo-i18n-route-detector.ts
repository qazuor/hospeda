/**
 * Detector behind `seo-editor-manual-pairs.guard.test.ts` (HOS-3199, HOS-3201).
 *
 * Decides, for one route source, whether any `requestBody:` can carry
 * `seoI18n` and, if so, whether every service write in the file goes through
 * `updateWithStaffSeoI18n` with that helper's transaction context.
 *
 * `requestBody:` expressions are EVALUATED, not pattern-matched: against the
 * real `@repo/schemas` exports, the file's own `const` declarations, and the
 * `export const` of any file it imports through a relative path (followed
 * recursively, re-exports included). `new Function` runs over this
 * repository's own route sources, never over external input.
 *
 * @module test/static-guards/seo-i18n-route-detector
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as schemas from '@repo/schemas';
import { z } from 'zod';

const SEO_I18N = 'seoI18n';
const WRITER_CALL = /\bupdateWithStaffSeoI18n\(\{/;
const MAX_DEPTH = 12;

/** Reads a file by absolute path; `undefined` when it does not exist. */
export type ReadSource = (path: string) => string | undefined;

/** Default {@link ReadSource}: the file system. */
export const readFromDisk: ReadSource = (path) =>
    existsSync(path) ? readFileSync(path, 'utf8') : undefined;

/** Removes `//` and `/* *\/` comments (good enough for route files). */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/**
 * Reads one expression starting at `start`: stops at a `,` / `;` / closing
 * bracket at depth 0, or at a line break at depth 0 that is not followed by a
 * `.` chain continuation.
 */
function readExpression(source: string, start: number): string {
    let depth = 0;
    let i = start;
    for (; i < source.length; i++) {
        const ch = source[i] as string;
        if (ch === '(' || ch === '{' || ch === '[') depth++;
        else if (ch === ')' || ch === '}' || ch === ']') {
            if (depth === 0) break;
            depth--;
        } else if (depth === 0 && (ch === ',' || ch === ';')) break;
        else if (depth === 0 && ch === '\n') {
            const rest = source.slice(i + 1).trimStart();
            if (!rest.startsWith('.')) break;
        }
    }
    return source
        .slice(start, i)
        .trim()
        .replace(/\s+as\s+const\b/g, '');
}

/** Balanced argument text of the call whose `(` is at `openAt`. */
function readCallArgs(source: string, openAt: number): string {
    let depth = 0;
    for (let i = openAt; i < source.length; i++) {
        const ch = source[i];
        if (ch === '(') depth++;
        else if (ch === ')') {
            depth--;
            if (depth === 0) return source.slice(openAt + 1, i);
        }
    }
    return source.slice(openAt + 1);
}

const SCHEMA_SCOPE: Readonly<Record<string, unknown>> = Object.fromEntries(
    Object.entries({ ...schemas, z }).filter(([name]) => /^[A-Za-z_$][\w$]*$/.test(name))
);

/** One source file in the resolution chain. */
interface SourceContext {
    readonly source: string;
    /** Absolute path, when known (needed to follow relative imports). */
    readonly file?: string;
    readonly read: ReadSource;
    readonly depth: number;
}

type Evaluated = { readonly schema: unknown } | { readonly unresolved: string };

/** Resolves `./x` / `../x.js` from `file` to an existing `.ts` source. */
function resolveRelative({
    from,
    specifier,
    read
}: {
    readonly from: string;
    readonly specifier: string;
    readonly read: ReadSource;
}): { readonly path: string; readonly source: string } | undefined {
    const base = resolve(dirname(from), specifier.replace(/\.js$/, ''));
    for (const path of [`${base}.ts`, `${base}/index.ts`, base]) {
        const source = read(path);
        if (source !== undefined) return { path, source };
    }
    return undefined;
}

/** Evaluates the value bound to `name` in `ctx`: a local const or a relative import. */
function resolveName({
    name,
    ctx
}: {
    readonly name: string;
    readonly ctx: SourceContext;
}): Evaluated | undefined {
    const local = new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?const\\s+${name}\\s*(?::[^=]+)?=`).exec(
        ctx.source
    );
    if (local) {
        return evaluateExpression({
            expression: readExpression(ctx.source, local.index + local[0].length),
            ctx
        });
    }
    if (!ctx.file) return undefined;
    const bindings = /(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g;
    for (const match of ctx.source.matchAll(bindings)) {
        for (const specifier of (match[1] ?? '').split(',')) {
            const [imported, alias] = specifier.trim().split(/\s+as\s+/);
            if ((alias ?? imported)?.trim() !== name || !imported) continue;
            const target = resolveRelative({
                from: ctx.file,
                specifier: match[2] ?? '',
                read: ctx.read
            });
            if (!target) return undefined;
            return resolveName({
                name: imported.trim(),
                ctx: {
                    source: stripComments(target.source),
                    file: target.path,
                    read: ctx.read,
                    depth: ctx.depth + 1
                }
            });
        }
    }
    return undefined;
}

/** Evaluates an expression against the schemas plus names resolved on demand. */
function evaluateExpression({
    expression,
    ctx
}: {
    readonly expression: string;
    readonly ctx: SourceContext;
}): Evaluated {
    if (ctx.depth > MAX_DEPTH) return { unresolved: `${expression} (resolution too deep)` };
    const scope: Record<string, unknown> = { ...SCHEMA_SCOPE };
    for (let attempt = 0; attempt < MAX_DEPTH; attempt++) {
        const names = Object.keys(scope);
        try {
            const evaluate = new Function(...names, `return (${expression});`);
            return { schema: evaluate(...names.map((name) => scope[name])) };
        } catch (error) {
            const missing =
                error instanceof ReferenceError
                    ? /^(\w+) is not defined/.exec(error.message)?.[1]
                    : undefined;
            if (!missing) return { unresolved: `${expression} (${String(error)})` };
            const resolved = resolveName({
                name: missing,
                ctx: { ...ctx, depth: ctx.depth + 1 }
            });
            if (!resolved) return { unresolved: `${expression} (${missing} is not defined)` };
            if ('unresolved' in resolved) {
                return { unresolved: `${expression} (${missing} could not be evaluated)` };
            }
            scope[missing] = resolved.schema;
        }
    }
    return { unresolved: expression };
}

/** Whether a Zod schema can carry a `seoI18n` key at any wrapper depth. */
export function canCarrySeoI18n(schema: unknown, seen = new Set<unknown>()): boolean {
    if (schema === null || typeof schema !== 'object' || seen.has(schema)) return false;
    seen.add(schema);
    const node = schema as {
        readonly shape?: Record<string, unknown>;
        readonly _zod?: { readonly def?: Record<string, unknown> };
    };
    if (node.shape && typeof node.shape === 'object') {
        if (SEO_I18N in node.shape) return true;
        return Object.values(node.shape).some((child) => canCarrySeoI18n(child, seen));
    }
    const def = node._zod?.def ?? {};
    const children = [
        def.innerType,
        def.in,
        def.out,
        def.element,
        def.left,
        def.right,
        def.schema,
        ...((def.options as unknown[] | undefined) ?? [])
    ];
    return children.some((child) => canCarrySeoI18n(child, seen));
}

/** One route file's verdict. */
export interface RouteVerdict {
    /** Whether some `requestBody` can carry `seoI18n`. */
    readonly carries: boolean;
    /** `requestBody` expressions that could not be evaluated (fail closed). */
    readonly unresolved: readonly string[];
    /** Writes that are not proven to run through the helper's transaction. */
    readonly problems: readonly string[];
}

/** The receiver text right before a member access, for messages only. */
function receiverLabel({ source, index }: { readonly source: string; readonly index: number }) {
    const before = source.slice(Math.max(0, index - 60), index).trimEnd();
    return before.split(/[\s=,;{]/).pop() || '<expression>';
}

/**
 * Lists the service writes of a source that are not provably made with the
 * helper's transaction context. Fails closed:
 *
 * - ANY member call named `update` / `create` — dot, optional chaining or
 *   bracket access, whatever precedes it (`svc.update`, `getSvc().update`,
 *   `new Svc().update`, `svc?.update`, `svc['update']`) — must end with the
 *   bound ctx argument;
 * - such a member that is NOT called on the spot (an alias, `.bind`, `.call`)
 *   and any destructuring of `update` / `create` is a problem;
 * - the callback must bind the context under a name of its own
 *   (`{ ctx: txCtx }`): bound as plain `ctx` it is indistinguishable, by text,
 *   from the Hono handler's `ctx`, so passing the handler's would look proven.
 */
function unprovenWrites({ source }: { readonly source: string }): string[] {
    const problems: string[] = [];
    const ctxName =
        /update:\s*(?:async\s*)?\(\s*\{[^}]*\bctx(?:\s*:\s*(\w+))?[^}]*\}\s*\)\s*=>/.exec(source);
    const boundCtx = ctxName?.[1];
    if (ctxName && (!boundCtx || boundCtx === 'ctx')) {
        problems.push(
            'binds the transaction context as `ctx`, which cannot be told apart from the handler ctx; rename it ({ ctx: txCtx })'
        );
    }
    const member = /(\?\.|\.)\s*(update|create)\b|(?:\?\.\s*)?\[\s*['"`](update|create)['"`]\s*\]/g;
    for (const match of source.matchAll(member)) {
        const index = match.index ?? 0;
        const end = index + match[0].length;
        const label = `${receiverLabel({ source, index })}.${match[2] ?? match[3]}`;
        const next = /^\s*(?:\?\.\s*)?\(/.exec(source.slice(end));
        if (!next) {
            problems.push(`${label} is referenced without being called (cannot prove its ctx)`);
            continue;
        }
        const args = readCallArgs(source, end + next[0].length - 1).trim();
        if (!boundCtx || boundCtx === 'ctx' || !new RegExp(`,\\s*${boundCtx}\\s*$`).test(args)) {
            problems.push(
                `${label}(...) does not receive the updateWithStaffSeoI18n transaction context`
            );
        }
    }
    for (const match of source.matchAll(/\{([^{}]*)\}\s*=(?!=|>)/g)) {
        if (/\b(update|create)\b/.test(match[1] ?? '')) {
            problems.push(`destructures update/create (cannot prove its ctx): {${match[1]}}`);
        }
    }
    return problems;
}

/**
 * Judges one route source.
 *
 * @param input.source - The route file's source.
 * @param input.file - Its absolute path (to follow relative imports).
 * @param input.read - How to read imported files (defaults to the disk).
 * @returns The verdict.
 */
export function judgeRouteSource({
    source: raw,
    file,
    read = readFromDisk
}: {
    readonly source: string;
    readonly file?: string;
    readonly read?: ReadSource;
}): RouteVerdict {
    const source = stripComments(raw);
    const ctx: SourceContext = { source, file, read, depth: 0 };
    const unresolved: string[] = [];
    let carries = false;
    for (const match of source.matchAll(/\brequestBody:\s*/g)) {
        const expression = readExpression(source, (match.index ?? 0) + match[0].length);
        const result = evaluateExpression({ expression, ctx });
        if ('unresolved' in result) unresolved.push(result.unresolved);
        else if (canCarrySeoI18n(result.schema)) carries = true;
    }
    if (!carries) return { carries, unresolved, problems: [] };

    const problems: string[] = [];
    if (!WRITER_CALL.test(source)) problems.push('does not call updateWithStaffSeoI18n({ ... })');
    problems.push(...unprovenWrites({ source }));
    return { carries, unresolved, problems };
}
