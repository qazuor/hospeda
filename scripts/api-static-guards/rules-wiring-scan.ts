/**
 * @file rules-wiring-scan.ts
 * @description api static guards that scan the whole API tree for a wiring defect:
 * email senders, lead funnels, the zod barrel and cold app imports (HOS-2808 T-7.2). Each
 * rule keeps the header of the vitest file it replaces.
 */

import { API, API_SRC, type ApiStaticRule, checkFile, scanFloor } from './core.js';

/**
 * Static guard: every outbound email path must carry the deployment marker.
 *
 * The marker that distinguishes a staging email from a production one is
 * applied in exactly two places: `sendAppEmail` (for `@repo/email`) and the
 * sender object handed to `BrevoEmailTransport` (for `@repo/notifications`).
 * A call site that reaches around either one still sends a perfectly valid
 * email, just an unattributable one, so the omission is invisible in review
 * and in every runtime test. Only a static check over the source catches it.
 *
 * The assertions anchor on the import statement rather than on a bare
 * `sendEmail` token, because several modules legitimately mention the function
 * name in prose doc-comments. Transports are checked per call site, not per file.
 */
const emailSenderDeploymentMarker: ApiStaticRule = {
    id: 'email-sender-deployment-marker',
    origin: 'apps/api/test/utils/email-sender.guard.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: API_SRC })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
        const violations: string[] = [];
        if (files.length <= 100) violations.push(`only ${files.length} files under ${API_SRC}`);
        const importPattern = /import\s*(?:type\s*)?{([^}]*)}\s*from\s*['"]@repo\/email['"]/g;
        for (const file of files) {
            const source = tree.read(file);
            if (file !== `${API_SRC}/utils/email-sender.ts`) {
                for (const match of source.matchAll(importPattern)) {
                    const names = (match[1] ?? '').split(',').map((name) => name.trim());
                    if (names.some((name) => /^sendEmail(\s+as\s+\w+)?$/.test(name))) {
                        violations.push(
                            `${file}: imports sendEmail from @repo/email directly; use sendAppEmail from utils/email-sender`
                        );
                    }
                }
            }
            for (const match of source.matchAll(/new\s+BrevoEmailTransport\s*\(/g)) {
                const callSite = source.slice(match.index, match.index + 300);
                const inline = callSite.includes('getEmailSender()');
                const boundArg = callSite.match(
                    /new\s+BrevoEmailTransport\s*\(\s*\w+\s*,\s*(\w+)\s*\)/
                )?.[1];
                const bound =
                    boundArg !== undefined &&
                    new RegExp(`const\\s+${boundArg}\\s*=\\s*getEmailSender\\(\\)`).test(source);
                if (!inline && !bound) {
                    const line = source.slice(0, match.index).split('\n').length;
                    violations.push(
                        `${file}:${line}: BrevoEmailTransport built without getEmailSender()`
                    );
                }
            }
        }
        violations.push(
            ...checkFile({
                tree,
                file: 'packages/notifications/src/services/notification.service.ts',
                absent: [/^\s*from:/m]
            })
        );
        return violations;
    }
};

/**
 * Finds every `new <className>(` construction and returns its argument list, by paren
 * matching (the calls span lines and nest object literals).
 */
export function findConstructions(args: {
    readonly source: string;
    readonly className: string;
}): readonly string[] {
    const { source, className } = args;
    const needle = `new ${className}(`;
    const calls: string[] = [];
    let index = source.indexOf(needle);
    while (index !== -1) {
        let depth = 0;
        let cursor = index + needle.length - 1;
        const start = cursor + 1;
        for (; cursor < source.length; cursor++) {
            const char = source[cursor];
            if (char === '(') depth += 1;
            else if (char === ')') {
                depth -= 1;
                if (depth === 0) break;
            }
        }
        calls.push(source.slice(start, cursor));
        index = source.indexOf(needle, cursor);
    }
    return calls;
}

/** Splits an argument list into its top-level arguments. */
export function splitTopLevelArgs(args: string): readonly string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const char of args) {
        if (char === '(' || char === '{' || char === '[') depth += 1;
        else if (char === ')' || char === '}' || char === ']') depth -= 1;
        if (char === ',' && depth === 0) {
            parts.push(current.trim());
            current = '';
            continue;
        }
        current += char;
    }
    if (current.trim().length > 0) parts.push(current.trim());
    return parts;
}

/**
 * CI guard: no lead funnel may be constructed without its ops alert (H-62 / H-148).
 *
 * The alert was not missing code: the code was there, complete, with a `TODO` beside it.
 * What was missing was the ARGUMENT, at multiple construction sites, none of which looked
 * wrong on its own: `new SomeLeadService({ logger: apiLogger })` type-checks, runs, and
 * quietly takes the branch where nobody is told. So the assertion is made over the
 * source: the public alliance intake route must build `AllianceLeadService` with its
 * intake notifier as the FOURTH argument. The parser is verified before it is trusted
 * (the walk is real and the construction is found at least once).
 */
const leadIntakeWiring: ApiStaticRule = {
    id: 'lead-intake-wiring',
    origin: 'apps/api/test/lib/lead-intake-wiring.guard.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: API_SRC })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
        const violations: string[] = [];
        if (files.length <= 200) violations.push(`only ${files.length} files under ${API_SRC}`);
        const all = files.flatMap((file) =>
            findConstructions({ source: tree.read(file), className: 'AllianceLeadService' })
        );
        if (all.length === 0) violations.push('no `new AllianceLeadService(` construction found');
        const route = files.find((file) => file.endsWith('routes/alliance/public/create-lead.ts'));
        if (!route) return [...violations, 'the public alliance intake route moved or was renamed'];
        const calls = findConstructions({
            source: tree.read(route),
            className: 'AllianceLeadService'
        });
        const args = splitTopLevelArgs(calls[0] ?? '');
        if (calls.length !== 1)
            violations.push(`${route}: expected 1 construction, found ${calls.length}`);
        if (args.length !== 4 || !(args[3] ?? '').includes('createAllianceLeadIntakeNotifyPort')) {
            violations.push(
                `${route}: AllianceLeadService must receive createAllianceLeadIntakeNotifyPort as its 4th argument`
            );
        }
        return violations;
    }
};

const Z_FROM_HONO = /^import(?: type)? \{[^}]*\bz\b[^}]*\} from '@hono\/zod-openapi';/m;
const Z_FROM_ZOD = /^import(?: type)? \{[^}]*\bz\b[^}]*\} from 'zod';/m;
const OPENAPI_CALL = /\.openapi\(/;
const PATCH_SOURCE = /from '@hono\/zod-openapi'|import '@hono\/zod-openapi'|utils\/zod'/;
const ZOD_SKIPPED_DIRS = new Set(['dist', 'coverage', 'test-results']);

/**
 * HOS-430: guards the invariants that keep `z` correctly typed and `.openapi()`
 * actually present at runtime.
 *
 * 1. Nothing sources `z` from `@hono/zod-openapi`. Its re-export resolves to
 *    `any` as of 1.5.2, which silently untypes every schema built from it.
 * 2. Any file that CALLS `.openapi()` sources `z` from the barrel. `.openapi()`
 *    is a monkey-patch applied to zod's prototype as an import side effect, but
 *    its type augmentation is global, so a file importing `z` straight from
 *    `zod` type-checks and then throws `.openapi is not a function` if it
 *    evaluates before anything imported `@hono/zod-openapi`. Importing `z` from
 *    `zod` is fine; only calling `.openapi()` on such an import is unsafe.
 * 3. The barrel keeps its side-effect import.
 *
 * Known blind spot: this reads source text, so a call built dynamically
 * (`const m = 'openapi'; schema[m]({...})`) is invisible to it, as is a `z` obtained
 * through a re-export chain. It scans `apps/api/src` and `apps/api/test`.
 */
const zodBarrel: ApiStaticRule = {
    id: 'zod-barrel',
    origin: 'apps/api/test/utils/zod-barrel.guard.test.ts',
    check: ({ tree }) => {
        const barrel = `${API_SRC}/utils/zod.ts`;
        const violations: string[] = [];
        const files = [`${API}/src`, `${API}/test`].flatMap((dir) => {
            const found = tree
                .walk({
                    dir,
                    skipDir: (name) => ZOD_SKIPPED_DIRS.has(name) || name.startsWith('.')
                })
                .filter((file) => /\.tsx?$/.test(file));
            violations.push(...scanFloor({ label: dir, files: found }));
            return found;
        });
        for (const file of files) {
            const source = tree.read(file);
            if (Z_FROM_HONO.test(source)) {
                violations.push(
                    `${file}: imports z from @hono/zod-openapi (untyped); use src/utils/zod`
                );
            }
            if (
                file !== barrel &&
                OPENAPI_CALL.test(source) &&
                Z_FROM_ZOD.test(source) &&
                !PATCH_SOURCE.test(source)
            ) {
                violations.push(
                    `${file}: calls .openapi() on a z imported from 'zod'; use src/utils/zod`
                );
            }
        }
        if (!/^import '@hono\/zod-openapi';$/m.test(tree.read(barrel))) {
            violations.push(`${barrel}: must keep its bare \`import '@hono/zod-openapi';\``);
        }
        return violations;
    }
};

const APP_IMPORT = /import\s*\(\s*['"][^'"]*src\/app(?:\.js)?['"]\s*\)/;

/** True when a dynamic app import appears inside a function body (indented). */
export function hasNestedAppImport(source: string): boolean {
    return source.split('\n').some((line) => APP_IMPORT.test(line) && /^\s/.test(line));
}

/**
 * Static guard for cold app imports (HOS-2219).
 *
 * A dynamic `import('…/src/app')` inside a hook or test runs under the 30 s
 * `hookTimeout`/`testTimeout`, and a cold import of the whole app under a
 * loaded CI runner can pass that. Such files must pass `APP_IMPORT_TIMEOUT_MS`.
 *
 * What it cannot see:
 * - It checks per file, not per call: one call with the timeout satisfies it
 *   for every other call in the same file.
 * - A top-level `await import(…)` (column 0) is exempt, because it runs during
 *   collection, which has no timeout.
 * - Static imports and imports through a helper in another file are not seen.
 */
const appImportTimeout: ApiStaticRule = {
    id: 'app-import-timeout',
    origin: 'apps/api/test/utils/app-import-timeout.guard.test.ts',
    check: ({ tree }) => {
        const dir = `${API}/test`;
        const files = tree.walk({ dir }).filter((file) => file.endsWith('.test.ts'));
        return [
            ...scanFloor({ label: dir, files }),
            ...files
                .filter((file) => {
                    const source = tree.read(file);
                    return hasNestedAppImport(source) && !source.includes('APP_IMPORT_TIMEOUT_MS');
                })
                .map(
                    (file) =>
                        `${file}: imports src/app inside a hook or test without APP_IMPORT_TIMEOUT_MS`
                )
        ];
    }
};

/** The scanning wiring rules, in report order. */
export const WIRING_SCAN_RULES: readonly ApiStaticRule[] = [
    emailSenderDeploymentMarker,
    leadIntakeWiring,
    zodBarrel,
    appImportTimeout
];
