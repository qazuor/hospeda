/**
 * @file rules-service-core.ts
 * @description The `packages/service-core` scanners of `check:package-scanners`
 * (HOS-2808 T-7.4) outside billing. Each rule keeps the header of the vitest file it
 * replaces, including what it cannot see.
 */

import { type ScannerRule, scanFloor } from './core.js';

const SC = 'packages/service-core/src';
const SCT = 'packages/service-core/test';

/** Newsletter: suppressed guest subscriptions are documented as internal no-ops. */
const newsletterFooter: ScannerRule = {
    id: 'newsletter-footer-contract',
    origin: `${SCT}/services/newsletter/newsletter-footer-contract.test.ts`,
    check: ({ tree }) => {
        const file = `${SC}/services/newsletter/newsletter-subscriber.service.ts`;
        const source = tree.read(file);
        const method = source.indexOf('public async subscribeGuest(');
        if (method < 0) return [`${file}: subscribeGuest not found`];
        const docs = source.slice(source.lastIndexOf('/**', method), method);
        const out: string[] = [];
        if (!/Terminal row.*no-op/.test(docs))
            out.push(`${file}: subscribeGuest docs must say a terminal row is a no-op`);
        if (docs.includes('NEWSLETTER_SUBSCRIBER_BLOCKED'))
            out.push(`${file}: subscribeGuest docs must not name NEWSLETTER_SUBSCRIBER_BLOCKED`);
        if (!/uniform public acknowledgment/.test(docs))
            out.push(`${file}: subscribeGuest docs must promise a uniform public acknowledgment`);
        return out;
    }
};

/** An import whose specifier points to another test file. */
export const TEST_IMPORT_SPECIFIER =
    /\bimport\s*(?:\(\s*)?(?:type\s*)?(?:[^;'"()]*?\s+from\s*)?['"]([^'"]+\.test(?:\.ts)?)['"]/g;

/** Test files never import another test file. */
const testFilesDoNotImportTests: ScannerRule = {
    id: 'test-files-do-not-import-tests',
    origin: `${SCT}/integration/test-files-do-not-import-tests.guard.test.ts`,
    check: ({ tree }) => {
        const files = tree.walk({ dir: SCT }).filter((path) => path.endsWith('.test.ts'));
        return [
            ...scanFloor({ label: SCT, files }),
            ...files.flatMap((file) =>
                [...tree.read(file).matchAll(TEST_IMPORT_SPECIFIER)].map(
                    (match) => `${file.slice(SCT.length + 1)}: ${match[1]}`
                )
            )
        ];
    }
};

/**
 * HOS-2176 guard: integration fixtures must not seed `plan_version.rank` with a random
 * draw. The rank feeds the partial unique index `uq_plan_version_sellable_current_rank`
 * while the integration database is shared by all workers, so a random draw reopens the
 * duplicate-key race `services/support/plan-version-rank.ts` closed. A line may carry the
 * marker `ALLOW_MATH_RANDOM:` (on it or directly above) when a rank-unrelated use is
 * genuinely justified.
 */
const noRandomPlanVersionRank: ScannerRule = {
    id: 'no-random-plan-version-rank',
    origin: `${SCT}/integration/no-random-plan-version-rank.guard.test.ts`,
    check: ({ tree }) => {
        const dir = `${SCT}/integration`;
        const files = tree.walk({ dir }).filter((path) => path.endsWith('.ts'));
        const out: string[] = [...scanFloor({ label: dir, files })];
        for (const file of files) {
            const lines = tree.read(file).split('\n');
            for (const [index, line] of lines.entries()) {
                if (!/\bMath\.random\s*\(/.test(line)) continue;
                const marked =
                    line.includes('ALLOW_MATH_RANDOM:') ||
                    (index > 0 && (lines[index - 1] ?? '').includes('ALLOW_MATH_RANDOM:'));
                if (!marked) out.push(`${file.slice(dir.length + 1)}:${index + 1}`);
            }
        }
        return out;
    }
};

/**
 * A static binding or side-effect import/export naming `@repo/i18n`. `\s+` after
 * `import` excludes `import(...)`; `(?!type\b)` excludes `import type` / `export type`.
 */
export const STATIC_I18N_REFERENCE =
    /\b(?:import|export)\s+(?!type\b)(?:[^'"`;]*?\bfrom\s+)?['"]@repo\/i18n(?:\/[^'"]*)?['"]/;

/**
 * TEST:7.3:R1: `packages/service-core/src` never statically imports `@repo/i18n`. The
 * barrel imports every locale JSON without import attributes; Playwright strips them and
 * native Node ESM then fails before the first e2e test. Copy the lazy per-subpath
 * `import('@repo/i18n/locales/<locale>/<namespace>.json', { with: { type: 'json' } })` of
 * `src/services/billing/plan-display-name.ts`. Type-only imports and dynamic `import()`
 * are allowed; a re-export counts as static.
 */
const noStaticI18nImport: ScannerRule = {
    id: 'no-static-i18n-import',
    origin: `${SCT}/guards/no-static-i18n-import.guard.test.ts`,
    check: ({ tree }) => {
        const files = tree.walk({ dir: SC }).filter((path) => path.endsWith('.ts'));
        return [
            ...scanFloor({ label: SC, files }),
            ...files
                .filter((file) => STATIC_I18N_REFERENCE.test(tree.read(file)))
                .map(
                    (file) =>
                        `${file}: static @repo/i18n import loads locale JSON; use a lazy import('@repo/i18n/locales/<locale>/<namespace>.json', { with: { type: 'json' } }) like src/services/billing/plan-display-name.ts`
                )
        ];
    }
};

/** One flat object-literal argument of a call, with its 1-indexed line. */
interface CallSite {
    readonly file: string;
    readonly line: number;
    readonly argument: string;
}

/** Every `callee({ ... })` argument in a source (non-greedy up to the first `})`). */
function flatCallSites(args: {
    readonly file: string;
    readonly source: string;
    readonly callee: string;
}): CallSite[] {
    const pattern = new RegExp(`${args.callee}\\(\\{([\\s\\S]*?)\\}\\)`, 'g');
    return [...args.source.matchAll(pattern)].map((match) => ({
        file: args.file,
        line: args.source.slice(0, match.index).split('\n').length,
        argument: match[1] ?? ''
    }));
}

/**
 * HOS-424 guard: a revalidation event that names an entity by `slug` must also carry its
 * `id`. Every detail page tags itself with both (`post-<slug>` and `post-<id>`), so a call
 * site forwarding only the slug purges half of what the page is addressed by, in silence.
 * Scope: the four content services whose entities have a cached detail page (the event
 * service's calls live in `event.revalidation.ts`, HOS-3086); a nested
 * object literal argument (which the extractor cannot parse) fails loudly.
 */
const entityRevalidationCarriesId: ScannerRule = {
    id: 'entity-revalidation-carries-id',
    origin: `${SCT}/revalidation/entity-revalidation-carries-id.guard.test.ts`,
    check: ({ tree }) => {
        const out: string[] = [];
        // HOS-3086: the event service's revalidation calls live in its own module.
        const groups: readonly (readonly string[])[] = [
            ['post/post.service'],
            ['event/event.service', 'event/event.revalidation'],
            ['destination/destination.service'],
            ['accommodation/accommodation.service']
        ];
        for (const group of groups) {
            const files = group.map((name) => `${SC}/services/${name}.ts`);
            const sites = files.flatMap((file) =>
                flatCallSites({ file, source: tree.read(file), callee: 'scheduleRevalidation' })
            );
            if (sites.length === 0) out.push(`no call site found in ${files.join(' or ')}`);
            for (const site of sites) {
                if (/\bslug\b/.test(site.argument) && !/\bid:/.test(site.argument)) {
                    out.push(`${site.file}:${site.line}: forwards slug without id`);
                }
                if (site.argument.includes('{')) {
                    out.push(
                        `${site.file}:${site.line}: nested object literal, extend the extractor`
                    );
                }
            }
        }
        return out;
    }
};

const RESERVED = ['page', 'pageSize', 'sortBy', 'sortOrder'] as const;

/** Each `_executeSearch` body: from its name to the next class member (comments stripped). */
export function extractExecuteSearchBodies(src: string): string[] {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const bodies: string[] = [];
    for (const m of code.matchAll(
        /(?:protected|public)\s+(?:override\s+)?async\s+_executeSearch\s*\(/g
    )) {
        const rest = code.slice((m.index ?? 0) + m[0].length);
        const next = rest.search(
            /\n {4}(?:protected|private|public|async|override|static|get|set)\b/
        );
        bodies.push(next === -1 ? rest : rest.slice(0, next));
    }
    return bodies;
}

/** The reserved pagination keys a body reads from `params` (a `_` binding is a discard). */
export function findParamsPaginationReads(body: string): string[] {
    const found = new Set<string>();
    for (const m of body.matchAll(new RegExp(`\\bparams\\.(${RESERVED.join('|')})\\b`, 'g'))) {
        if (m[1]) found.add(m[1]);
    }
    for (const m of body.matchAll(/const\s*\{([^}]*)\}\s*=\s*params\b/g)) {
        for (const entry of (m[1] ?? '').split(',')) {
            const match = entry.trim().match(/^(\w+)\s*(?::\s*(\w+))?/);
            const key = match?.[1];
            const binding = match?.[2] ?? key;
            if (
                key &&
                binding &&
                (RESERVED as readonly string[]).includes(key) &&
                !binding.startsWith('_')
            ) {
                found.add(key);
            }
        }
    }
    return [...found];
}

/**
 * HOS-1917: a service's `_executeSearch` never reads pagination from `params`.
 * `BaseCrudRead.search` moves `page`, `pageSize`, `sortBy` and `sortOrder` onto
 * `ctx.pagination` first, so a service reading them from `params` silently answers page 1.
 * Allowlist entries need a reason; a stale entry (fixed, or file gone) also fails.
 */
const searchPaginationFromCtx: ScannerRule = {
    id: 'search-pagination-from-ctx',
    origin: `${SCT}/base/search-pagination-from-ctx.guard.test.ts`,
    check: ({ tree }) => {
        const dir = `${SC}/services`;
        const allowlist = new Set([
            'sponsorship/sponsorship.service.ts',
            'sponsorship/sponsorshipLevel.service.ts',
            'sponsorship/sponsorshipPackage.service.ts'
        ]);
        const offenders = new Map<string, string[]>();
        for (const file of tree.walk({ dir })) {
            if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
            const reads = extractExecuteSearchBodies(tree.read(file)).flatMap(
                findParamsPaginationReads
            );
            if (reads.length > 0) offenders.set(file.slice(dir.length + 1), [...new Set(reads)]);
        }
        return [
            ...[...offenders]
                .filter(([file]) => !allowlist.has(file))
                .map(
                    ([file, keys]) =>
                        `${dir}/${file}: _executeSearch reads ${keys.join(', ')} from params`
                ),
            ...[...allowlist]
                .filter((file) => !offenders.has(file))
                .map((file) => `${dir}/${file}: stale allowlist entry, remove it`)
        ];
    }
};

/**
 * HOS-1069 guard: every `resolveInitialModerationState()` call site forwards `degraded`,
 * and none hard-codes `degraded: false`. `degraded` is optional on the resolver's input on
 * purpose, so dropping it type-checks and passes; only this scan catches it. At least four
 * call sites must be found, or the scan itself broke.
 */
const degradedIsForwarded: ScannerRule = {
    id: 'degraded-is-forwarded',
    origin: `${SCT}/services/moderation/degraded-is-forwarded.guard.test.ts`,
    check: ({ tree }) => {
        const sites = tree
            .walk({ dir: `${SC}/services` })
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
            .filter((file) => !file.endsWith('review-moderation.helpers.ts'))
            .flatMap((file) =>
                flatCallSites({
                    file,
                    source: tree.read(file),
                    callee: 'resolveInitialModerationState'
                })
            );
        return [
            ...(sites.length >= 4 ? [] : [`found ${sites.length} call site(s), expected >= 4`]),
            ...sites
                .filter((site) => !/\bdegraded\s*:/.test(site.argument))
                .map((site) => `${site.file}:${site.line}: does not pass degraded`),
            ...sites
                .filter((site) => /\bdegraded\s*:\s*false\b/.test(site.argument))
                .map((site) => `${site.file}:${site.line}: hard-codes degraded: false`)
        ];
    }
};

/**
 * Verdict literals within 60 characters of a decision construct (`===`, `!==`, `==`, `!=`,
 * `case`, `.includes(`, `.has(`, `new Set(`, `switch`), comments stripped.
 */
export function findHandRolledDecisions(source: string): string[] {
    const liveCode = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const decisions = [
        ...liveCode.matchAll(
            /(===|!==|==|!=|\bcase\b|\.includes\s*\(|\.has\s*\(|new Set\s*\(|\bswitch\b)/g
        )
    ].map((m) => m.index ?? -1);
    const found: string[] = [];
    for (const literal of liveCode.matchAll(
        /['"](?:first_publish|has_active_sub|subscription_required)['"]/g
    )) {
        const at = literal.index ?? -1;
        if (decisions.some((d) => Math.abs(d - at) <= 60)) {
            found.push(
                liveCode
                    .slice(Math.max(0, at - 60), at + 60)
                    .replace(/\s+/g, ' ')
                    .trim()
            );
        }
    }
    return found;
}

/**
 * HOS-1183 AC-4: every "may this listing go live?" decision routes through
 * `publishEligibilityAllowsPublish`, never a hand-rolled comparison against a verdict
 * literal. It flags a verdict literal next to a decision construct, not the literal alone
 * (the union tuple, the ServiceError reason and the resolver's return are legitimate). The
 * exclusion list is empty; the predicate file itself needs none.
 */
const publishEligibility: ScannerRule = {
    id: 'publish-eligibility-canonical-predicate',
    origin: `${SCT}/services/accommodation/publish-eligibility-canonical-predicate.guard.test.ts`,
    check: ({ tree }) => {
        const files = tree.walk({ dir: SC }).filter((path) => /\.tsx?$/.test(path));
        const predicateFile = `${SC}/services/accommodation/accommodation.types.ts`;
        return [
            ...scanFloor({ label: SC, files }),
            ...(tree.exists(predicateFile)
                ? []
                : [`${predicateFile}: the predicate's home is gone`]),
            ...files.flatMap((file) =>
                findHandRolledDecisions(tree.read(file)).map(
                    (hit) => `${file}: ${hit} (call publishEligibilityAllowsPublish(eligibility))`
                )
            )
        ];
    }
};

/** Returns `[start, end)` of the balanced span that opens at `openIndex`. */
function balancedSpan(
    source: string,
    openIndex: number,
    open: string,
    close: string
): [number, number] {
    let depth = 0;
    for (let i = openIndex; i < source.length; i++) {
        if (source[i] === open) depth++;
        else if (source[i] === close) {
            depth--;
            if (depth === 0) return [openIndex, i + 1];
        }
    }
    return [openIndex, source.length];
}

/** The span of a method's body, found after its parameter list closes. */
function methodBodySpan(source: string, methodName: string): [number, number] {
    const declaration = source.indexOf(methodName);
    if (declaration < 0) return [-1, -1];
    const paren = source.indexOf('(', declaration);
    if (paren < 0) return [-1, -1];
    const [, parenEnd] = balancedSpan(source, paren, '(', ')');
    const brace = source.indexOf('{', parenEnd);
    if (brace < 0) return [-1, -1];
    return balancedSpan(source, brace, '{', '}');
}

/** An invocation of the injected permission callback (`check:` passes it, not a call). */
export const CHECK_INVOCATION = /\b(?:permissionCheck|check)\s*\(/g;
/** A direct invocation of a write-path permission hook (never `.bind(this)`). */
export const WRITE_HOOK_INVOCATION =
    /this\._can(?:Update|SoftDelete|HardDelete|Restore|Delete|UpdateVisibility)\s*\(/g;

/**
 * HOS-706: the write pipeline cannot refuse a foreign row in a way that confirms the id
 * exists. WIRING: the injected check is invoked only inside `_assertWritePermission`, which
 * runs it through `maskForeignRowRefusal`. BYPASS: a file that fetches through
 * `_getAndValidateEntity` never calls a write-path hook outside the mask. Neither anchors on
 * `403`/`'FORBIDDEN'`; both anchor on the hook and mask names, with instrument checks so a
 * rename cannot turn it green. Comments are stripped first.
 */
const writePathExistenceDisclosure: ScannerRule = {
    id: 'write-path-existence-disclosure',
    origin: `${SCT}/utils/write-path-existence-disclosure.guard.test.ts`,
    check: ({ tree }) => {
        const read = (name: string): string =>
            tree.read(`${SC}/base/${name}`).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
        const names = [
            'base.service.ts',
            'base.crud.write.ts',
            'base.crud.read.ts',
            'base.crud.admin.ts',
            'base.crud.permissions.ts',
            'base.crud.related.service.ts',
            'base.crud.service.ts'
        ];
        const out: string[] = names
            .filter((name) => read(name).length <= 200)
            .map((name) => `${name}: 200 characters or fewer, the path is wrong`);
        const fetchesRow = /_getAndValidateEntity[<(]/;
        if (!fetchesRow.test(read('base.crud.write.ts')))
            out.push('base.crud.write.ts no longer fetches through _getAndValidateEntity');
        const source = read('base.service.ts');
        const [maskStart, maskEnd] = methodBodySpan(source, '_assertWritePermission');
        if (maskStart < 0) return [...out, 'base.service.ts: _assertWritePermission not found'];
        if (!source.slice(maskStart, maskEnd).includes('maskForeignRowRefusal(')) {
            out.push('base.service.ts: _assertWritePermission must call maskForeignRowRefusal(');
        }
        for (const match of source.matchAll(CHECK_INVOCATION)) {
            const index = match.index ?? 0;
            if (index < maskStart || index >= maskEnd) {
                out.push(
                    `base.service.ts: unmasked ${source.slice(index, index + 60).split('\n')[0]}`
                );
            }
        }
        for (const name of names) {
            const code = read(name);
            if (!fetchesRow.test(code)) continue;
            const masked = [...code.matchAll(/this\._assertWritePermission\s*\(/g)].map((m) =>
                balancedSpan(code, code.indexOf('(', m.index ?? 0), '(', ')')
            );
            for (const match of code.matchAll(WRITE_HOOK_INVOCATION)) {
                const index = match.index ?? 0;
                if (!masked.some(([start, end]) => index >= start && index < end)) {
                    out.push(`${name}: ${code.slice(index, index + 50).split('\n')[0]}`);
                }
            }
        }
        return out;
    }
};

/** The service-core scanners outside billing. */
export const SERVICE_CORE_RULES: readonly ScannerRule[] = [
    newsletterFooter,
    testFilesDoNotImportTests,
    noRandomPlanVersionRank,
    noStaticI18nImport,
    entityRevalidationCarriesId,
    searchPaginationFromCtx,
    degradedIsForwarded,
    publishEligibility,
    writePathExistenceDisclosure
];
