/**
 * @file rules-ai.ts
 * @description api static guards over the AI surface: contexts, quotas and usage writers
 * (HOS-2808 T-7.2). Each rule keeps the header of the vitest file it replaces.
 */

import {
    API_SRC,
    type ApiStaticRule,
    checkFile,
    scanFloor,
    stripCommentsKeepUrls
} from './core.js';

/**
 * HOS-2258 T-2: the venue AI context must not carry linked videos, so a plan without
 * `can_embed_video` cannot leak one through the chat. The gate lives in the public
 * projection; this pins that no side door is added in any AI context module.
 */
const aiContextNoVideo: ApiStaticRule = {
    id: 'ai-context-no-video',
    origin: 'apps/api/test/services/ai-context/venue-no-video.test.ts',
    check: ({ tree }) => {
        const dir = `${API_SRC}/services/ai-context`;
        const files = tree.walk({ dir, shallow: true }).filter((file) => file.endsWith('.ts'));
        return [
            ...scanFloor({ label: dir, files }),
            ...files
                .filter((file) => /video/i.test(tree.read(file)))
                .map((file) => `${file}: an AI context module must never read videos`)
        ];
    }
};

/** The vertical-specific forms `list_promotions` may not contain. */
const PROMOTION_RULES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
    {
        name: 'a vertical or entity type enum member',
        pattern: /\.(ACCOMMODATION|VENUE|EXPERIENCE)\b/
    },
    { name: 'a quoted vertical literal', pattern: /(['"`])(accommodation|venue|experience)\1/ },
    {
        name: 'a switch on vertical or entityType',
        pattern: /switch\s*\([^)]*\b(vertical|entityType)\b/
    },
    {
        name: 'a comparison of vertical or entityType with a literal or an enum member',
        pattern: /\b(vertical|entityType)\b\s*[!=]==?\s*(['"`]|[A-Z][A-Za-z]*\.)/
    }
];

/** The rules a `list_promotions` source breaks, comments removed first. */
export function promotionViolations(source: string): string[] {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
    return PROMOTION_RULES.filter(({ pattern }) => pattern.test(code)).map(({ name }) => name);
}

/**
 * HOS-2925 AC-19: `list_promotions` has no logic per vertical.
 *
 * Everything that differs between verticals comes from `OWNER_PROMOTION_SCOPES`
 * (`@repo/schemas`). This fails when a file of the tool folder names a vertical or an
 * entity type: an enum member, a quoted literal of one of them, or a branch that compares
 * `vertical` / `entityType` with a literal or an enum member.
 *
 * What it does NOT see (read before trusting a green):
 * - an alias (`const { VENUE } = VerticalEnum`);
 * - a string built at runtime (`'ven' + 'ue'`, a template with a variable);
 * - a vertical named in a COMMENT (comments are stripped on purpose);
 * - logic that decides per vertical without naming one;
 * - files outside `apps/api/src/mcp/tools/promotion/`.
 */
const listPromotionsVerticalAgnostic: ApiStaticRule = {
    id: 'list-promotions-vertical-agnostic',
    origin: 'apps/api/test/mcp/tools/promotion/list-promotions.vertical-agnostic.guard.test.ts',
    check: ({ tree }) => {
        const files = tree
            .walk({ dir: `${API_SRC}/mcp/tools/promotion` })
            .filter((file) => file.endsWith('.ts'));
        const names = files.map((file) => file.split('/').pop());
        return [
            ...['list-promotions.ts', 'promotion-reader.ts', 'promotion-status.ts']
                .filter((name) => !names.includes(name))
                .map((name) => `${name}: not found in the promotion tool folder`),
            ...files.flatMap((file) =>
                promotionViolations(tree.read(file)).map((rule) => `${file}: ${rule}`)
            )
        ];
    }
};

/** A UTC month derivation: the removed helper, or a month read off a UTC getter. */
export const UTC_MONTH_PATTERN = /\bgetUtcMonthRange\b|\.getUTCMonth\s*\(|\.setUTCMonth\s*\(/;

/** `date_trunc(` calls over `created_at`/`createdAt` that carry no `AT TIME ZONE`. */
export function findUtcDateTruncOverCreatedAt(source: string): string[] {
    const offenders: string[] = [];
    for (const match of source.matchAll(/date_trunc\s*\(/gi)) {
        const call = source.slice(match.index, match.index + 240).split(/\)\s*[,`;]/)[0] ?? '';
        if (/created_?at/i.test(call) && !/AT\s+TIME\s+ZONE/i.test(call)) offenders.push(call);
    }
    return offenders;
}

const QUOTA_FILES = [
    'apps/api/src/utils/listing-access/ai-quota-gate.ts',
    'apps/api/src/utils/listing-access/ai-quota-catalog.ts',
    'apps/api/src/routes/user/protected/ai-usage.ts',
    'apps/api/src/services/ai-quota-balance.ts'
] as const;

/**
 * Guard: no AI quota or usage code path derives a UTC month (HOS-2674 D-2b).
 *
 * Every monthly AI window is the Argentina calendar month, built by `getQuotaMonthRange`.
 * A single `getUTCMonth()` or `getUtcMonthRange` in these paths would silently
 * reintroduce a window 3 hours off from the one the counter shows, and a bare
 * `date_trunc('month'|'day', created_at)` buckets in UTC.
 *
 * Scope: `packages/ai-core/src`, `apps/api/src/routes/ai/`, the quota gate, the usage
 * endpoint and the threshold module. Non-AI uses in `apps/api/src` are out of scope. It
 * scans comment-stripped code, so JSDoc may name the removed helpers.
 */
const aiQuotaMonthArgentina: ApiStaticRule = {
    id: 'ai-quota-month-argentina',
    origin: 'apps/api/test/guards/ai-quota-month-argentina.guard.test.ts',
    check: ({ tree }) => {
        const files = [
            ...[
                'packages/ai-core/src',
                'apps/api/src/routes/ai',
                'apps/api/src/services/ai-quota-threshold'
            ].flatMap((dir) =>
                tree
                    .walk({ dir, skipDir: (name) => name === 'dist' })
                    .filter((file) => /\.tsx?$/.test(file))
            ),
            ...QUOTA_FILES
        ];
        const violations: string[] =
            files.length > 40 ? [] : [`only ${files.length} files scanned, expected > 40`];
        violations.push(
            ...QUOTA_FILES.filter((file) => !tree.exists(file)).map((file) => `${file}: missing`)
        );
        for (const suffix of ['monthly-call-count.ts', 'ceiling.ts', 'usage-reporting.ts']) {
            if (!files.some((file) => file.endsWith(suffix)))
                violations.push(`no scanned file ends with ${suffix}`);
        }
        for (const file of files.filter((candidate) => tree.exists(candidate))) {
            const code = stripCommentsKeepUrls(tree.read(file));
            if (UTC_MONTH_PATTERN.test(code)) violations.push(`${file}: derives a UTC month`);
            if (findUtcDateTruncOverCreatedAt(code).length > 0)
                violations.push(`${file}: date_trunc over created_at without AT TIME ZONE`);
        }
        return violations;
    }
};

const WRITERS = ['recordAiUsage', 'meterAiUsage', 'enforceAiQuota', 'insertAiUsage'] as const;
type Writer = (typeof WRITERS)[number];

/** Every production call site of an `ai_usage` writer, declared by hand. */
const AI_USAGE_INVENTORY: readonly {
    readonly file: string;
    readonly writer: Writer;
    readonly count: number;
    readonly kind: 'chat' | 'not-chat' | 'passthrough';
}[] = [
    {
        file: 'apps/api/src/routes/ai/protected/chat.finalize.ts',
        writer: 'recordAiUsage',
        count: 1,
        kind: 'chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/chat.ts',
        writer: 'enforceAiQuota',
        count: 2,
        kind: 'chat'
    },
    {
        file: 'apps/api/src/utils/listing-access/ai-quota-gate.ts',
        writer: 'recordAiUsage',
        count: 1,
        kind: 'passthrough'
    },
    {
        file: 'packages/ai-core/src/usage/usage-recorder.ts',
        writer: 'insertAiUsage',
        count: 1,
        kind: 'passthrough'
    },
    {
        file: 'apps/api/src/utils/ai-usage-metering.ts',
        writer: 'recordAiUsage',
        count: 1,
        kind: 'passthrough'
    },
    // HOS-2101: the chat-answer classifier meters its own call with `userId: null` and its own feature.
    {
        file: 'apps/api/src/services/ai-chat-answer-classifier.ts',
        writer: 'recordAiUsage',
        count: 1,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/accommodation/protected/import-from-url.ts',
        writer: 'recordAiUsage',
        count: 1,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/search-chat.ts',
        writer: 'enforceAiQuota',
        count: 1,
        kind: 'not-chat'
    },
    // HOS-3049: the search-chat metering moved verbatim into a module shared by every vertical.
    {
        file: 'apps/api/src/routes/ai/protected/search-chat.stream-finalize.ts',
        writer: 'meterAiUsage',
        count: 2,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/text-improve.ts',
        writer: 'enforceAiQuota',
        count: 1,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/text-improve.ts',
        writer: 'meterAiUsage',
        count: 2,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/translate.ts',
        writer: 'enforceAiQuota',
        count: 1,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/translate.ts',
        writer: 'meterAiUsage',
        count: 2,
        kind: 'not-chat'
    },
    // HOS-2105: FAQ draft quota and usage belong to the listing owner; no visitor consumer.
    {
        file: 'apps/api/src/routes/ai/protected/listing-question-faq-draft.ts',
        writer: 'enforceAiQuota',
        count: 1,
        kind: 'not-chat'
    },
    {
        file: 'apps/api/src/routes/ai/protected/listing-question-faq-draft.ts',
        writer: 'meterAiUsage',
        count: 2,
        kind: 'not-chat'
    },
    // HOS-2658: the listing translation runner gates and meters the owner's `translate` feature.
    {
        file: 'apps/api/src/services/translation/metered-translation.ts',
        writer: 'enforceAiQuota',
        count: 1,
        kind: 'not-chat'
    },
    // HOS-3110: reserve the venue owner's translation quota on the first batch.
    {
        file: 'apps/api/src/services/translation/menu-translation.ts',
        writer: 'enforceAiQuota',
        count: 1,
        kind: 'not-chat'
    },
    // HOS-2658: a paid attempt that delivered nothing, a persistence throw and the success row.
    {
        file: 'apps/api/src/services/translation/metered-translation.ts',
        writer: 'meterAiUsage',
        count: 3,
        kind: 'not-chat'
    },
    // HOS-3213: staff translate-now and batch write one `translate` row per request, off-quota.
    {
        file: 'apps/api/src/services/translation/translation-spend-metering.ts',
        writer: 'meterAiUsage',
        count: 1,
        kind: 'not-chat'
    }
];

const CHAT_FEATURE_REFERENCE = /'chat(?:_venue|_experience)?'|CHAT_FEATURE_BY_ENTITY_TYPE/;

/** The argument text of every `writer(` call (not the declaration), by paren matching. */
export function callBlocks(args: { readonly source: string; readonly writer: string }): string[] {
    const { source, writer } = args;
    const blocks: string[] = [];
    for (const match of source.matchAll(new RegExp(`(?<!function )(?<!\\w)${writer}\\(`, 'g'))) {
        let depth = 0;
        const start = match.index + match[0].length - 1;
        for (let i = start; i < source.length; i += 1) {
            const ch = source[i];
            if (ch === '(') depth += 1;
            else if (ch === ')') {
                depth -= 1;
                if (depth === 0) {
                    blocks.push(source.slice(start, i + 1));
                    break;
                }
            }
        }
    }
    return blocks;
}

/**
 * Guard: every `ai_usage` writer that can write a listing-chat row carries the visitor as
 * `consumerUserId` (HOS-2100).
 *
 * HOS-2095 keys a chat row to the listing OWNER and puts the visitor on
 * `consumer_user_id`; the consumer count also counts legacy rows with a NULL consumer, a
 * permanent fallback, so a future `chat*` writer that forgets `consumerUserId` would bill
 * the wrong person and fail nowhere.
 *
 * 1. The call sites of `recordAiUsage(`, `meterAiUsage(`, `enforceAiQuota(` and
 *    `insertAiUsage(` in production code are EXACTLY the inventory, with their counts.
 * 2. A `chat` site passes the visitor (`consumerUserId`, or `usageAttribution` for a quota
 *    gate), never as a literal `undefined`/`null`.
 * 3. A `not-chat` site names no chat feature and does not read `CHAT_FEATURE_BY_ENTITY_TYPE`.
 * 4. The pass-through writers forward what they receive.
 *
 * What it does NOT see: a call through an alias or a dynamic property; a value that is
 * `undefined` at runtime although the source names a variable; a direct Drizzle
 * `db.insert(aiUsage)`; a feature computed at runtime from an unrelated variable.
 */
const aiUsageChatConsumer: ApiStaticRule = {
    id: 'ai-usage-chat-consumer',
    origin: 'apps/api/test/guards/ai-usage-chat-consumer.guard.test.ts',
    check: ({ tree }) => {
        const skipDir = (name: string): boolean => ['dist', 'test', '__tests__'].includes(name);
        const files = [API_SRC, ...tree.subdirs('packages').map((pkg) => `packages/${pkg}/src`)]
            .flatMap((dir) => tree.walk({ dir, skipDir, optional: dir !== API_SRC }))
            .filter((file) => /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file));
        const found = new Map<string, { readonly blocks: string[]; readonly source: string }>();
        for (const file of files) {
            const source = stripCommentsKeepUrls(tree.read(file));
            for (const writer of WRITERS) {
                const blocks = callBlocks({ source, writer });
                if (blocks.length > 0) found.set(`${file}|${writer}`, { blocks, source });
            }
        }
        const violations: string[] = [];
        const declared = new Map(
            AI_USAGE_INVENTORY.map((site) => [`${site.file}|${site.writer}`, site.count])
        );
        for (const key of new Set([...declared.keys(), ...found.keys()])) {
            const actual = found.get(key)?.blocks.length ?? 0;
            if (declared.get(key) !== actual)
                violations.push(
                    `${key}: declared ${declared.get(key) ?? 0} call(s), found ${actual}`
                );
        }
        for (const site of AI_USAGE_INVENTORY) {
            const entry = found.get(`${site.file}|${site.writer}`);
            if (site.kind === 'chat') {
                const field =
                    site.writer === 'enforceAiQuota' ? 'usageAttribution' : 'consumerUserId';
                for (const block of entry?.blocks ?? []) {
                    if (
                        !new RegExp(`\\b${field}\\b`).test(block) ||
                        new RegExp(`\\b${field}\\s*:\\s*(undefined|null)\\b`).test(block)
                    ) {
                        violations.push(
                            `${site.file} (${site.writer}): a chat call must pass the visitor as ${field}`
                        );
                    }
                }
            }
            if (site.kind === 'not-chat') {
                if (
                    (entry?.blocks ?? []).some((block) => CHAT_FEATURE_REFERENCE.test(block)) ||
                    (entry?.source ?? '').includes('CHAT_FEATURE_BY_ENTITY_TYPE')
                ) {
                    violations.push(
                        `${site.file} (${site.writer}): a not-chat site names a listing-chat feature`
                    );
                }
            }
        }
        const recorder =
            found.get('packages/ai-core/src/usage/usage-recorder.ts|insertAiUsage')?.blocks ?? [];
        if (
            recorder.length !== 1 ||
            !/consumerUserId:\s*consumerUserId\b/.test(recorder[0] ?? '')
        ) {
            violations.push('usage-recorder.ts: insertAiUsage must forward consumerUserId');
        }
        const gate =
            found.get('apps/api/src/utils/listing-access/ai-quota-gate.ts|recordAiUsage')?.blocks ??
            [];
        if (
            gate.length !== 1 ||
            !/consumerUserId:\s*args\.usageAttribution\.consumerUserId/.test(gate[0] ?? '')
        ) {
            violations.push(
                'ai-quota-gate.ts: recordAiUsage must forward args.usageAttribution.consumerUserId'
            );
        }
        return violations;
    }
};

/**
 * AI access policy: routes enforce monthly quotas inline after validation, never through
 * `createAiQuotaMiddleware`, and keep their burst rate limits and usage metering.
 * HOS-2100 moved the chat's post-stream metering into `chat.finalize.ts`, which only
 * `chat.ts` imports.
 */
const aiQuotaEnforcement: ApiStaticRule = {
    id: 'ai-quota-enforcement',
    origin: 'apps/api/test/routes/ai/quota-enforcement.test.ts',
    check: ({ tree }) => {
        const dir = `${API_SRC}/routes/ai/protected`;
        return [
            { name: 'chat', usage: 'recordAiUsage', usageFile: 'chat.finalize' },
            {
                name: 'search-chat',
                usage: 'meterAiUsage',
                usageFile: 'search-chat.stream-finalize'
            },
            { name: 'text-improve', usage: 'meterAiUsage', usageFile: 'text-improve' },
            { name: 'translate', usage: 'meterAiUsage', usageFile: 'translate' }
        ].flatMap(({ name, usage, usageFile }) => [
            ...checkFile({
                tree,
                file: `${dir}/${name}.ts`,
                present: [
                    /\bcreateAiRateLimitMiddlewares\s*\(/,
                    ...(usageFile === name ? [] : [`from './${usageFile}.js'`])
                ],
                absent: [/\bcreateAiQuotaMiddleware\s*\(/]
            }),
            ...checkFile({ tree, file: `${dir}/${usageFile}.ts`, present: [`${usage}(`] })
        ]);
    }
};

/** The AI rules, in report order. */
export const AI_RULES: readonly ApiStaticRule[] = [
    aiContextNoVideo,
    listPromotionsVerticalAgnostic,
    aiQuotaMonthArgentina,
    aiUsageChatConsumer,
    aiQuotaEnforcement
];
