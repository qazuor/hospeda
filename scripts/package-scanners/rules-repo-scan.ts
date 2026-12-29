/**
 * @file rules-repo-scan.ts
 * @description The scanners of `check:package-scanners` (HOS-2808 T-7.4) that read every
 * workspace's production source, `packages/*\/src` and `apps/*\/src`.
 *
 * Four of them listed their candidates with `git grep -l --untracked` or `git ls-files`
 * (a readdir walk of the monorepo timed out inside a vitest worker). Here they walk the
 * same directories through the shared tree, which is read once for all of them. A walk
 * also sees git-ignored files under those directories (a dozen today), so it is stricter
 * than the git listing, never looser.
 */

import { type ScannerRule, type SourceTree, workspaceSrcRoots } from './core.js';

const BINARY = /\.(png|jpe?g|webp|gif|ico|avif|woff2?|ttf|otf|pdf|mp4|snap)$/i;

/** Every non-binary file under the workspace `src` roots, sorted. */
function productionFiles(tree: SourceTree): readonly string[] {
    return workspaceSrcRoots(tree)
        .flatMap((dir) => tree.walk({ dir }))
        .filter((path) => !BINARY.test(path));
}

/** The index just past the `)` that closes the call opened at `openParen`. */
function endOfCall(source: string, openParen: number): number {
    let depth = 0;
    let quote: "'" | '"' | '`' | null = null;
    for (let index = openParen; index < source.length; index++) {
        const char = source[index];
        if (quote) {
            if (char === '\\') index++;
            else if (char === quote) quote = null;
            continue;
        }
        if (char === "'" || char === '"' || char === '`') {
            quote = char;
            continue;
        }
        if (char === '(') depth++;
        if (char === ')' && --depth === 0) return index + 1;
    }
    return source.length;
}

/** domain_event ordering violations of one source file. */
export function domainEventOrderViolations(args: {
    readonly name: string;
    readonly source: string;
}): string[] {
    const { name, source } = args;
    const violations: string[] = [];
    for (const match of source.matchAll(/(\.orderBy|selectDistinctOn)\s*\(/g)) {
        const openParen = (match.index ?? 0) + match[0].lastIndexOf('(');
        const call = source.slice(openParen, endOfCall(source, openParen));
        const clause =
            match[1] === 'selectDistinctOn' ? (call.slice(1).split(',', 1)[0] ?? '') : call;
        if (clause.includes('domainEvent.occurredAt') && !clause.includes('domainEvent.seq')) {
            const line = source.slice(0, match.index ?? 0).split('\n').length;
            violations.push(
                `${name}:${line}: ${match[1]} domainEvent.occurredAt without domainEvent.seq`
            );
        }
    }
    for (const template of source.matchAll(/\bsql(?:<[^`]*>)?`([^`]*)`/gs)) {
        const body = template[1] ?? '';
        const offset = template.index ?? 0;
        for (const order of body.matchAll(/\bORDER\s+BY\b[^)]*/gi)) {
            if (!/occurred_at/i.test(order[0])) continue;
            // `mail_delivery_event` has no `seq` column; its ordering carries its own
            // `received_at` tie-break (HOS-3771). The carve-out is by the exact table
            // the nearest `FROM` names, so a real `domain_event` ordering — or any
            // table whose name merely starts the same — still needs `seq`.
            const nearestFrom = [
                ...body.slice(0, order.index ?? 0).matchAll(/\bFROM\s+([a-zA-Z_][a-zA-Z0-9_]*)/gi)
            ].at(-1);
            if (nearestFrom?.[1]?.toLowerCase() === 'mail_delivery_event') continue;
            const tail = body.slice((order.index ?? 0) + order[0].length);
            const boundary = tail.search(/\bLIMIT\b|\)/i);
            const clause = `${order[0]}${boundary < 0 ? tail : tail.slice(0, boundary)}`;
            if (!/\bseq\b/i.test(clause)) {
                violations.push(
                    `${name}: raw SQL ORDER BY occurred_at without seq (offset ${offset})`
                );
            }
        }
    }
    return violations;
}

/**
 * domain_event chronological ordering has seq tie-breaks. Scope: direct Drizzle column
 * references and sql`...` templates under package and app src directories. Aliased table
 * references, ordering performed in JavaScript, and SQL assembled outside a tagged template
 * are outside its scan and need explicit coverage if introduced. The one carve-out is a
 * raw-SQL ordering whose nearest `FROM` is exactly `mail_delivery_event`, which has no
 * `seq` column and ties on `received_at` instead (HOS-3771).
 */
const domainEventOrder: ScannerRule = {
    id: 'domain-event-order-tiebreak',
    origin: 'packages/db/test/models/domain-event-order-tiebreak.guard.test.ts',
    check: ({ tree }) =>
        productionFiles(tree)
            .filter(
                (path) => path.endsWith('.ts') && !path.startsWith('packages/db/src/migrations/')
            )
            .flatMap((name) => domainEventOrderViolations({ name, source: tree.read(name) }))
};

const PRODUCTION_SOURCE = /^(packages|apps)\/[^/]+\/src\//;

/** Allowed users of the stamped provider read sharing (HOS-1999). */
const SHARE_ALLOWED = new Set([
    'packages/payments/src/provider/provider-read-scope.ts',
    'packages/payments/src/index.ts',
    'packages/service-core/src/services/billing/reconciliation/period-charges/read-charge-for-act.ts'
]);

/** HOS-1999 violations over candidate files. */
export function shareProviderReadViolations(
    files: readonly { readonly path: string; readonly source: string }[]
): string[] {
    const violations: string[] = [];
    for (const { path, source } of files) {
        if (!/\b(shareProviderReadForAct|memoizeInProviderReadScope)\b/.test(source)) continue;
        if (/\bshareProviderReadForAct\b/.test(source) && !SHARE_ALLOWED.has(path)) {
            violations.push(
                `${path}: shareProviderReadForAct may only be used by readChargeForAct (spec §6.2)`
            );
        }
        if (
            /\bmemoizeInProviderReadScope\b/.test(source) &&
            !path.startsWith('packages/payments/src/')
        ) {
            violations.push(
                `${path}: memoizeInProviderReadScope is internal to packages/payments/src`
            );
        }
    }
    return violations;
}

/** Candidate files whose text matches `pattern`, with their source. */
function candidates(args: {
    readonly tree: SourceTree;
    readonly pattern: RegExp;
}): { readonly path: string; readonly source: string }[] {
    return productionFiles(args.tree)
        .filter((path) => PRODUCTION_SOURCE.test(path))
        .map((path) => ({ path, source: args.tree.read(path) }))
        .filter(({ source }) => args.pattern.test(source));
}

/** Names the files of `required` that the scan did not reach. */
function unreached(args: {
    readonly found: readonly { readonly path: string }[];
    readonly required: Iterable<string>;
}): string[] {
    const paths = new Set(args.found.map(({ path }) => path));
    return [...args.required]
        .filter((path) => !paths.has(path))
        .map((path) => `${path}: not reached by the scan, so it proves nothing`);
}

/**
 * HOS-1999 (spec §6.2, decision 2026-11-03): a stamped `ProviderRead` may be shared only
 * through `shareProviderReadForAct`, keyed by act identity, and its only consumer is
 * `readChargeForAct`. Raw-input memoization (`memoizeInProviderReadScope`) stays inside
 * `packages/payments/src`.
 */
const shareProviderRead: ScannerRule = {
    id: 'share-provider-read-for-act',
    origin: 'packages/service-core/test/guards/share-provider-read-for-act.guard.test.ts',
    check: ({ tree }) => {
        const found = candidates({
            tree,
            pattern: /shareProviderReadForAct|memoizeInProviderReadScope/
        });
        return [
            ...unreached({ found, required: SHARE_ALLOWED }),
            ...shareProviderReadViolations(found)
        ];
    }
};

const PASSES_ALLOWED = new Set([
    'packages/service-core/src/services/billing/reconciliation/sweep/reconciliation-sweep.service.ts',
    'packages/service-core/src/services/billing/reconciliation/sweep/sweep-slice-open.ts',
    'packages/db/src/models/reconciliation-sweep-run/reconciliation-sweep-run.model.ts',
    'packages/db/src/schemas/vertical/reconciliation-sweep-run.dbschema.ts'
]);

/** passes_completed writer violations over candidate files. */
export function passesCompletedViolations(
    files: readonly { path: string; source: string }[]
): string[] {
    return files
        .filter(
            ({ path, source }) =>
                PRODUCTION_SOURCE.test(path) &&
                /\bpassesCompleted\s*:|\bpasses_completed\b/.test(source) &&
                !PASSES_ALLOWED.has(path)
        )
        .map(
            ({ path }) =>
                `${path}: passes_completed writes are restricted to sweep progress infrastructure`
        );
}

/** Production writers of passes_completed only at the guarded progress boundaries. */
const passesCompleted: ScannerRule = {
    id: 'passes-completed-only-with-rows',
    origin: 'packages/service-core/test/guards/passes-completed-only-with-rows.guard.test.ts',
    check: ({ tree }) => {
        const found = candidates({ tree, pattern: /passesCompleted\s*:|passes_completed/ }).filter(
            ({ path }) => path.endsWith('.ts')
        );
        return [
            ...unreached({ found, required: PASSES_ALLOWED }),
            ...passesCompletedViolations(found)
        ];
    }
};

const SNAPSHOT_INVENTORY =
    'packages/service-core/src/services/billing/reconciliation/period-charges/read-charge-inventory.ts';
const SNAPSHOT_PORT =
    'packages/service-core/src/services/billing/reconciliation/charge-snapshots/closed-charge-snapshots.ts';

/** closedChargeSnapshots.find consumers other than the inventory reader and the port. */
export function closedChargeSnapshotViolations(
    files: readonly { readonly path: string; readonly source: string }[]
): string[] {
    const allowed = new Set([SNAPSHOT_INVENTORY, SNAPSHOT_PORT]);
    return files.flatMap(({ path, source }) =>
        /\bclosedChargeSnapshots\s*\.\s*find\s*\(/.test(source) && !allowed.has(path)
            ? [`${path}: closedChargeSnapshots.find is reserved for readChargeInventory`]
            : []
    );
}

/** The closed charge snapshot lookup has one consumer: readChargeInventory. */
const closedChargeSnapshots: ScannerRule = {
    id: 'closed-charge-snapshots-single-consumer',
    origin: 'packages/service-core/test/guards/closed-charge-snapshots-single-consumer.guard.test.ts',
    check: ({ tree }) => {
        const found = candidates({ tree, pattern: /closedChargeSnapshots\s*\.\s*find/ });
        return [
            ...unreached({ found, required: [SNAPSHOT_INVENTORY] }),
            ...closedChargeSnapshotViolations([
                ...found,
                { path: SNAPSHOT_PORT, source: tree.read(SNAPSHOT_PORT) }
            ])
        ];
    }
};

const SWEEP_ALLOWED = new Set([
    'packages/service-core/src/services/billing/reconciliation/sweep/reconciliation-sweep.types.ts',
    'packages/service-core/src/services/billing/reconciliation/sweep/reconciliation-sweep.service.ts'
]);
const SWEEP_PRODUCTION =
    /^(?:(?:packages|apps)\/[^/]+\/(?:src|scripts)|scripts)\/.+\.(?:ts|tsx|mts|cts|js|mjs)$/;
const TEST_PATH = /(?:^|\/)(?:test|tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Production files that request the sweep's test-only single mode. */
export function sweepSingleModeViolations(
    files: readonly { path: string; source: string }[]
): string[] {
    return files
        .filter(({ path }) => SWEEP_PRODUCTION.test(path) && !TEST_PATH.test(path))
        .filter(({ path }) => !SWEEP_ALLOWED.has(path))
        .filter(
            ({ source }) =>
                /\bmode\s*:\s*['"`]single['"`]/.test(source) ||
                (/\brunReconciliationSweep\b/.test(source) && /['"`]single['"`]/.test(source))
        )
        .map(({ path }) => `${path}: the sweep's single mode is test-only`);
}

/**
 * `runReconciliationSweep` defaults to the leased `cycle` mode. The single mode is a
 * test-only escape hatch: its run has no cycle id, so it bypasses the partial unique "one
 * open slice" index of migration 0187 (`cycle_id IS NOT NULL`). Production source (every
 * workspace's `src` and `scripts`, and the root `scripts/`) must never request it.
 */
const sweepSingleMode: ScannerRule = {
    id: 'sweep-single-mode-test-only',
    origin: 'packages/service-core/test/guards/sweep-single-mode-test-only.guard.test.ts',
    check: ({ tree }) => {
        const dirs = ['packages', 'apps'].flatMap((group) =>
            tree
                .subdirs(group)
                .flatMap((name) => [`${group}/${name}/src`, `${group}/${name}/scripts`])
        );
        const paths = [
            ...dirs.flatMap((dir) => tree.walk({ dir, optional: true })),
            ...tree.walk({ dir: 'scripts' })
        ]
            .filter((path) => SWEEP_PRODUCTION.test(path))
            .sort();
        const out: string[] = [];
        if (paths.length <= 100)
            out.push(`only ${paths.length} production file(s) scanned, expected > 100`);
        out.push(...unreached({ found: paths.map((path) => ({ path })), required: SWEEP_ALLOWED }));
        return [
            ...out,
            ...sweepSingleModeViolations(paths.map((path) => ({ path, source: tree.read(path) })))
        ];
    }
};

/** The scanners over every workspace's production source. */
export const REPO_SCAN_RULES: readonly ScannerRule[] = [
    domainEventOrder,
    shareProviderRead,
    passesCompleted,
    closedChargeSnapshots,
    sweepSingleMode
];
