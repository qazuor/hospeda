/**
 * @file admin-mutation-audit.guard.test.ts
 * @description Static guard for HOS-3786: every admin route that modifies leaves a trace.
 *
 * It walks the REAL mounted app, not the files, and fails when a POST, PUT, PATCH or DELETE
 * under `/api/v1/admin/` neither runs `adminMutationAudit` before its handler (writing the
 * intent first, HOS-3785, and after a permission check) nor is declared a read, with its reason, in
 * `src/middlewares/admin-mutation-audit.exemptions.ts`.
 *
 * The lists below are frozen in BOTH directions: a new offender fails, and so does an entry
 * that no longer applies (its route is gone, is recorded now, or stopped modifying).
 *
 * ## What it cannot see
 *
 * - A route mounted by hand outside `/api/v1/admin/`, whoever uses it.
 * - An action that modifies with a GET.
 * - Whether an exempt route really changes nothing: that is read by a person, and is why the
 *   exemptions are frozen here too.
 * - A permission decided inside a handler. It fails when NO permission check is mounted
 *   before the audit, but it cannot tell that the mounted one asks for the right permission,
 *   nor that the handler refuses something else later: that 403 does leave its rows.
 * - An audit mounted without the body's schema: the row is there, with no field names.
 *
 * @module test/static-guards/admin-mutation-audit
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { adminMutationAudit } from '../../src/middlewares/admin-mutation-audit';
import {
    type AdminAuditExemption,
    READS_SENT_AS_ADMIN_POST
} from '../../src/middlewares/admin-mutation-audit.exemptions';
import { adminAuthMiddleware } from '../../src/middlewares/authorization';
import { validateApiEnv } from '../../src/utils/env';
import { getRouteManifest, type RouteManifestRow } from '../helpers/route-manifest';

/** Routes nobody records yet. It can only shrink: never add one to make a new route pass. */
const UNRECORDED: readonly string[] = [];

/** The declared reads, as `METHOD pattern`. A new one is added here on purpose. */
const EXEMPT: readonly string[] = [
    'POST /api/v1/admin/billing/agreements/:id/versions/preview',
    'POST /api/v1/admin/billing/agreements/preview',
    'POST /api/v1/admin/billing/agreements/customers/lookup',
    'POST /api/v1/admin/accommodations/batch',
    'POST /api/v1/admin/amenities/batch',
    'POST /api/v1/admin/attractions/batch',
    'POST /api/v1/admin/billing-addon-products/:productId/version-publication/preview',
    'POST /api/v1/admin/billing-deadlines/preview',
    'POST /api/v1/admin/billing-permanent-grants/:permanentGrantId/anchors/preview',
    'POST /api/v1/admin/billing-permanent-grants/preview',
    'POST /api/v1/admin/billing-prices/preview',
    'POST /api/v1/admin/commercial-proposals/:id/versions/:number/email-preview',
    'POST /api/v1/admin/destinations/batch',
    'POST /api/v1/admin/direct-emails/check-recipients',
    'POST /api/v1/admin/direct-emails/preview',
    'POST /api/v1/admin/events/batch',
    'POST /api/v1/admin/experiences/batch',
    'POST /api/v1/admin/features/batch',
    'POST /api/v1/admin/newsletter/campaigns/:id/resolve-preview',
    'POST /api/v1/admin/newsletter/schedules/:id/simulate',
    'POST /api/v1/admin/plan-catalog/plans/:planId/versions/preview',
    'POST /api/v1/admin/plan-migrations/preview',
    'POST /api/v1/admin/points-of-interest/batch',
    'POST /api/v1/admin/posts/batch',
    'POST /api/v1/admin/public-stats/preview',
    'POST /api/v1/admin/users/batch',
    'POST /api/v1/admin/venues/batch',
    'POST /api/v1/admin/vertical-deadlines/preview'
];

/** Floor of the routes checked, so that an empty walk does not pass. */
const MIN_CHANGES_CHECKED = 400;

const MIN_REASON_LENGTH = 15;
const WRITE_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const changesOf = (rows: readonly RouteManifestRow[]): readonly RouteManifestRow[] =>
    rows.filter((row) => row.tier === 'admin' && WRITE_METHODS.has(row.method));

/** Everything wrong with the register, one message per route. */
const auditViolations = ({
    rows,
    unrecorded = [],
    exemptions = [],
    frozenExemptions = exemptions.map(({ method, pattern }) => `${method} ${pattern}`)
}: {
    readonly rows: readonly RouteManifestRow[];
    readonly unrecorded?: readonly string[];
    readonly exemptions?: readonly AdminAuditExemption[];
    readonly frozenExemptions?: readonly string[];
}): readonly string[] => {
    const changes = new Map(changesOf(rows).map((row) => [row.key, row]));
    const exemptKeys = exemptions.map(({ method, pattern }) => `${method} ${pattern}`);
    return [
        ...[...changes.values()]
            .filter((row) => row.audit === null)
            .filter((row) => !exemptKeys.includes(row.key) && !unrecorded.includes(row.key))
            .map(
                (row) =>
                    `${row.key} modifies and leaves no audit row. Build it with createAdminRoute, ` +
                    'or mount adminMutationAudit after its permission gate. If it only reads, add ' +
                    'it with its reason to admin-mutation-audit.exemptions.ts and to EXEMPT here.'
            ),
        ...[...changes.values()]
            .filter((row) => row.audit === 'before-permission')
            .map(
                (row) =>
                    `${row.key} is audited before any permission check, so anybody with a session ` +
                    'fills the register. Mount the check before adminMutationAudit.'
            ),
        ...unrecorded
            .filter((key) => changes.get(key)?.audit !== null)
            .map((key) => `${key} is in UNRECORDED and no longer needs it. Delete the entry.`),
        ...exemptKeys
            .filter((key) => !changes.has(key))
            .map(
                (key) => `${key} is exempt and no admin route that modifies matches it. Delete it.`
            ),
        ...exemptions
            .filter(({ reason }) => reason.trim().length < MIN_REASON_LENGTH)
            .map(({ method, pattern }) => `${method} ${pattern} is exempt without a real reason.`),
        ...exemptKeys
            .filter((key, index) => exemptKeys.indexOf(key) !== index)
            .map((key) => `${key} is exempt twice.`),
        ...exemptKeys
            .filter((key) => !frozenExemptions.includes(key))
            .map((key) => `${key} is exempt and not in EXEMPT. Check that it changes nothing.`),
        ...frozenExemptions
            .filter((key) => !exemptKeys.includes(key))
            .map((key) => `${key} is in EXEMPT and is not exempt any more. Delete the entry.`)
    ];
};

describe('HOS-3786 static guard: every admin change is recorded', () => {
    let rows: readonly RouteManifestRow[] = [];

    beforeAll(() => {
        validateApiEnv();
        rows = getRouteManifest({ app: initApp() }).rows;
    });

    it('walks the real app (not vacuous)', () => {
        expect(changesOf(rows).length).toBeGreaterThanOrEqual(MIN_CHANGES_CHECKED);
        expect(rows.find((row) => row.key === 'PATCH /api/v1/admin/attractions/:id')?.audit).toBe(
            'recorded'
        );
    });

    it('every admin route that modifies is recorded or a declared read', () => {
        const violations = auditViolations({
            rows,
            unrecorded: UNRECORDED,
            exemptions: READS_SENT_AS_ADMIN_POST,
            frozenExemptions: EXEMPT
        });
        expect(violations, violations.join('\n')).toEqual([]);
    });
});

describe('HOS-3803 static guard: nobody brings back the audit that stored the body', () => {
    it('no source file names auditMiddleware', () => {
        const src = resolve(import.meta.dirname, '../../src');
        const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) =>
            file.endsWith('.ts')
        );
        expect(files.length).toBeGreaterThan(MIN_CHANGES_CHECKED);
        expect(
            files.filter((file) =>
                /\bauditMiddleware\b/.test(readFileSync(join(src, file), 'utf8'))
            )
        ).toEqual([]);
    });
});

/**
 * Text of every call to `auditLog` or an `audit*` wrapper. A declaration is not a call, and
 * neither is a comment line.
 */
const auditCallsOf = (text: string): readonly string[] => {
    const source = text.replaceAll(/^\s*(?:\/?\*|\/\/).*$/gm, '');
    return [...source.matchAll(/(?<!function\s)\baudit(?:Log|[A-Z]\w*)\(/g)].map((match) => {
        const start = match.index + match[0].length;
        let depth = 1;
        let end = start;
        while (depth > 0 && end < source.length) {
            if (source[end] === '(') depth += 1;
            if (source[end] === ')') depth -= 1;
            end += 1;
        }
        return source.slice(start, end - 1);
    });
};

/**
 * Request values in an audit call. Object.keys extracts names, not values.
 * Aliases with arbitrary names are not followed across statements.
 */
const passesWholeBody = (call: string): boolean =>
    /\b(?:requestBody|rawBody|parsedBody|reqBody|body)\b(?!\s*\.\s*\w*[Ii]d\b)|\binput\b(?!\s*(?:\??\.|:))|\b\w+\.req\.(?:json|valid)\s*\(/.test(
        call
            .replaceAll(/Object\.keys\((?:[^()]|\([^()]*\))*\)/g, '')
            .replaceAll(/\bin\s+input\b/g, '')
            .replaceAll(/(['"`])(?:\\.|(?!\1)[^\\])*?\1/g, '')
    );

describe('HOS-3803 static guard: no audit record stores a request body', () => {
    const api = resolve(import.meta.dirname, '../..');
    const files = ['src', 'scripts'].flatMap((folder) =>
        readdirSync(join(api, folder), { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.ts'))
            .map((file) => join(folder, file))
    );

    it('no call to the audit log passes one', () => {
        const calls = files.flatMap((file) =>
            auditCallsOf(readFileSync(join(api, file), 'utf8')).map((call) => ({ file, call }))
        );
        expect(calls.length).toBeGreaterThan(50);
        expect(calls.filter(({ call }) => passesWholeBody(call))).toEqual([]);
    });

    it('no audit entry has a place for one', () => {
        expect(readFileSync(join(api, 'src/utils/audit-logger.ts'), 'utf8')).not.toMatch(
            /readonly \w*body\??:/i
        );
    });

    it.each([
        'auditLog({ requestBody: input.data })',
        'auditLog({ metadata: body })',
        'auditLog({ ...body, actorId: actor.id })',
        'auditIntegrationAdminMutation({ ctx, fieldNames: names(body) })',
        'auditLog({ data: input })',
        'auditLog({ data: await ctx.req.json() })',
        'auditLog({ data: ctx.req.valid("json") })',
        'auditLog({ data: body.contactEmail })'
    ])('sees it in %s', (source) => {
        expect(auditCallsOf(source).some(passesWholeBody)).toBe(true);
    });

    it.each([
        'auditLog({ fieldNames: Object.keys((body as Input) ?? {}) })',
        'auditLog({ fieldNames: ["contactEmail"] })',
        'auditLog({ fieldNames: ["body", "input"] })',
        'auditLog({ metadata: { planId: body.planId } })',
        'auditLog({ metadata: { planId: target.id } })'
    ])('accepts %s', (source) => {
        expect(auditCallsOf(source).some(passesWholeBody)).toBe(false);
    });
});

describe('HOS-3786 static guard: it fails when it should', () => {
    const PATH = '/api/v1/admin/things/:id';
    const REASON = 'Lists the things of a batch of ids';
    const manifest = (build: (app: Hono) => unknown) => {
        const app = new Hono();
        build(app);
        return getRouteManifest({ app }).rows;
    };
    const bare = manifest((app) => app.post(PATH, (c) => c.text('')));
    const gate = adminAuthMiddleware();
    const recorded = manifest((app) =>
        app.post(PATH, gate, adminMutationAudit(), (c) => c.text(''))
    );

    it('names an unrecorded route and says what to do', () => {
        const [message, ...rest] = auditViolations({ rows: bare });
        expect(rest).toEqual([]);
        expect(message).toContain(`POST ${PATH}`);
        expect(message).toContain('createAdminRoute');
        expect(message).toContain('adminMutationAudit');
    });

    it('accepts a recorded route, also behind a router-level mount', () => {
        const routerLevel = manifest((app) => {
            app.use('/api/v1/admin/things/*', gate, adminMutationAudit());
            app.delete(PATH, (c) => c.text(''));
        });
        expect(auditViolations({ rows: recorded })).toEqual([]);
        expect(auditViolations({ rows: routerLevel })).toEqual([]);
    });

    it('does not accept an audit that runs after the handler', () => {
        const late = manifest((app) => {
            app.post(PATH, (c) => c.text(''));
            app.use('/api/v1/admin/things/*', adminMutationAudit());
        });
        expect(auditViolations({ rows: late })).toHaveLength(1);
    });

    it('does not accept an audit without a permission check before it', () => {
        const open = manifest((app) => app.post(PATH, adminMutationAudit(), (c) => c.text('')));
        const late = manifest((app) =>
            app.post(PATH, adminMutationAudit(), gate, (c) => c.text(''))
        );
        for (const rows of [open, late]) {
            expect(auditViolations({ rows })).toEqual([
                expect.stringContaining('before any permission check')
            ]);
        }
    });

    it('ignores reads and the other tiers', () => {
        const others = manifest((app) => {
            app.get(PATH, (c) => c.text(''));
            app.post('/api/v1/protected/things', (c) => c.text(''));
        });
        expect(auditViolations({ rows: others })).toEqual([]);
    });

    it('fails on an UNRECORDED entry that is recorded now or is gone', () => {
        const unrecorded = [`POST ${PATH}`];
        expect(auditViolations({ rows: bare, unrecorded })).toEqual([]);
        expect(auditViolations({ rows: recorded, unrecorded })).toHaveLength(1);
        expect(auditViolations({ rows: [], unrecorded })).toHaveLength(1);
    });

    it('accepts an exemption with a reason and names one that expired', () => {
        const exemptions = [{ method: 'POST', pattern: PATH, reason: REASON }] as const;
        const reads = manifest((app) => app.get(PATH, (c) => c.text('')));
        expect(auditViolations({ rows: bare, exemptions })).toEqual([]);
        for (const expired of [[], reads]) {
            expect(auditViolations({ rows: expired, exemptions })).toEqual([
                expect.stringContaining(`POST ${PATH}`)
            ]);
        }
    });

    it('fails on an exemption without a reason, repeated, or out of the frozen list', () => {
        const exemption = { method: 'POST', pattern: PATH, reason: REASON } as const;
        const check = (exemptions: readonly AdminAuditExemption[], frozen?: readonly string[]) =>
            auditViolations({ rows: bare, exemptions, frozenExemptions: frozen });
        expect(check([{ ...exemption, reason: 'read only' }])).toHaveLength(1);
        expect(check([exemption, exemption])).toHaveLength(1);
        expect(check([exemption], [])).toHaveLength(1);
        expect(auditViolations({ rows: [], frozenExemptions: [`POST ${PATH}`] })).toHaveLength(1);
    });
});
