/**
 * HOS-3297: the commercial proposals end to end through the API.
 *
 * - AC-2.3: an issued version survives any later change of the catalog or of the
 *   conditions, to the byte, through renewing, accepting and undoing.
 * - AC-2.8: no language of the PDF names the base plan or says it was adjusted.
 * - AC-5.3: every registered route, read from the manifest, refuses an actor
 *   without the permission before it looks at the row.
 * - AC-5.4: the permission granted to somebody who is not SUPER_ADMIN works from
 *   their next request.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    addonProducts,
    and,
    commercialProposals,
    commercialProposalVersions,
    eq,
    getDb,
    plans,
    planVersions,
    platformSettings,
    rolePermission,
    userPermission
} from '@repo/db';
import { COMMERCIAL_PROPOSAL_DEFAULTS, PermissionEnum, RoleEnum } from '@repo/schemas';
import { setUserPermissionsCacheInvalidator } from '@repo/service-core';
import { PDFDocument } from 'pdf-lib';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { invalidateUserPermissionsCache } from '../../../src/utils/user-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';
import { drawsText, inflatedStreams } from '../../helpers/pdf-text';
import {
    createDualInstanceHarness,
    grantRole,
    Jar,
    rebuildAuthInstances
} from '../auth/dual-instance.helpers';
import {
    draftBody,
    NOW,
    PROPOSAL_PERMISSIONS,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

const SETTINGS_KEY = 'commercial.proposalDefaults';
const DAY = 86_400_000;

/** One word, so a wrapped line cannot split it, and found nowhere else. */
const PLAN_NAME = 'Zafiroplan';

/** The registered routes of the module, never a hand-written list. */
const routes = (
    JSON.parse(
        readFileSync(resolve(import.meta.dirname, '../../../route-manifest.json'), 'utf8')
    ) as { routes: { method: string; path: string }[] }
).routes.filter(({ path }) => path === proposalsPath || path.startsWith(`${proposalsPath}/`));

let app: ReturnType<typeof initApp>;
let staffId: string;
let catalog: Awaited<ReturnType<typeof seedCatalog>>;
let now = NOW;
let previousSettings: (typeof platformSettings.$inferSelect)[] = [];

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    // Without mock headers a request carries a real session or nobody.
    vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock: { now: () => new Date(now) } });
    rebuildAuthInstances({ useSecureCookies: false });
    // What `src/index.ts` wires at startup, which a test app never runs.
    setUserPermissionsCacheInvalidator(invalidateUserPermissionsCache);
    staffId = await seedStaff();
    catalog = await seedCatalog();
    await getDb().update(plans).set({ name: PLAN_NAME }).where(eq(plans.id, catalog.planId));
    previousSettings = await getDb()
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.key, SETTINGS_KEY));
});
beforeEach(() => {
    now = NOW;
});
afterAll(async () => {
    await getDb().delete(platformSettings).where(eq(platformSettings.key, SETTINGS_KEY));
    if (previousSettings.length > 0)
        await getDb().insert(platformSettings).values(previousSettings);
    await catalog?.retire();
    vi.unstubAllEnvs();
    await testDb.teardown();
});

const request = (
    method: string,
    path: string,
    body?: unknown,
    headers = proposalHeaders({ id: staffId })
) =>
    app.request(path, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

/** A call that must succeed; answers its data. */
const call = async (method: string, path: string, body?: unknown) => {
    const response = await request(method, `${proposalsPath}${path}`, body);
    expect(response.status).toBeLessThan(300);
    return (await response.json()).data;
};

const createIssued = async (overrides: Record<string, unknown> = {}): Promise<string> => {
    const created = await call('POST', '', draftBody(catalog.planVersionId, overrides));
    await call('POST', `/${created.id}/issue`, { expectedUpdatedAt: created.updatedAt });
    return created.id;
};

const download = async (id: string, versionNumber: number) => {
    const response = await request('GET', `${proposalsPath}/${id}/versions/${versionNumber}/pdf`);
    expect(response.status).toBe(200);
    return {
        fileName: response.headers.get('content-disposition') ?? '',
        bytes: new Uint8Array(await response.arrayBuffer())
    };
};

const storedVersion = async (id: string, versionNumber: number) => {
    const [row] = await getDb()
        .select()
        .from(commercialProposalVersions)
        .where(
            and(
                eq(commercialProposalVersions.proposalId, id),
                eq(commercialProposalVersions.versionNumber, versionNumber)
            )
        );
    if (!row) throw new Error('version missing');
    return row;
};

const statusOf = async (id: string): Promise<string> => (await call('GET', `/${id}`)).status;

describe('an issued version on paper (AC-2.8)', () => {
    it.each([
        'es',
        'en',
        'pt'
    ])('never names the base plan nor its adjustment in %s', async (locale) => {
        const [plan] = await getDb().select().from(plans).where(eq(plans.id, catalog.planId));
        if (!plan) throw new Error('plan missing');
        const asSold = {
            entitlements: [
                { key: 'publish_accommodations', quota: null },
                { key: 'view_basic_stats', quota: null }
            ],
            limits: [{ key: 'max_accommodations', value: 3 }]
        };
        const [adjustedLine] = draftBody(catalog.planVersionId).lines as Record<string, unknown>[];

        for (const [line, adjusted] of [
            [{ ...adjustedLine, ...asSold }, false],
            [adjustedLine, true]
        ] as const) {
            const id = await createIssued({ locale, lines: [line] });
            // The line really is on that plan, and staff does see it.
            expect((await storedVersion(id, 1)).content.lines[0]).toMatchObject({
                planName: PLAN_NAME,
                adjusted
            });

            const { bytes, fileName } = await download(id, 1);

            expect(drawsText(bytes, 'Zulema')).toBe(true);
            const doc = await PDFDocument.load(bytes);
            const metadata = [
                doc.getTitle(),
                doc.getSubject(),
                doc.getAuthor(),
                doc.getKeywords(),
                doc.getCreator(),
                doc.getProducer()
            ].join('\n');
            expect(metadata).toMatch(/P-\d{4,} v1/);
            const readable = `${metadata}\n${fileName}\n${Buffer.from(bytes).toString('latin1')}\n${inflatedStreams(bytes).toString('latin1')}`;
            for (const word of [PLAN_NAME, plan.slug, 'proposal-api-']) {
                expect(drawsText(bytes, word)).toBe(false);
                expect(readable.toLowerCase()).not.toContain(word.toLowerCase());
            }
            for (const word of ['ersonaliz', 'ustomi', 'justad', 'djusted']) {
                expect(drawsText(bytes, word)).toBe(false);
                expect(readable).not.toContain(word);
            }
        }
    });
});

describe('the cycle of a proposal (AC-2.3)', () => {
    it('keeps the issued version whatever happens to the catalog and the conditions', async () => {
        const db = getDb();
        const id = await createIssued({
            lines: [
                {
                    vertical: 'accommodation',
                    planVersionId: catalog.planVersionId,
                    entitlements: [{ key: 'publish_accommodations', quota: null }],
                    limits: [{ key: 'max_accommodations', value: 4 }],
                    complements: [{ addonVersionId: catalog.addonVersionId, quantity: 1 }]
                }
            ]
        });
        const before = await storedVersion(id, 1);
        const original = await download(id, 1);
        const expectUntouched = async () => {
            expect(await storedVersion(id, 1)).toEqual(before);
            const again = await download(id, 1);
            expect(again.fileName).toBe(original.fileName);
            expect(Buffer.from(again.bytes).equals(Buffer.from(original.bytes))).toBe(true);
        };

        // Renamed.
        await db.update(plans).set({ name: 'Rubiplan' }).where(eq(plans.id, catalog.planId));
        await expectUntouched();

        // Another version published.
        const [current] = await db
            .select()
            .from(planVersions)
            .where(eq(planVersions.id, catalog.planVersionId));
        if (!current) throw new Error('plan version missing');
        const published = await db.transaction(async (tx) => {
            await tx
                .update(planVersions)
                .set({ current: false })
                .where(eq(planVersions.id, current.id));
            const [row] = await tx
                .insert(planVersions)
                .values({
                    planId: current.planId,
                    vertical: current.vertical,
                    rank: current.rank,
                    sellable: true,
                    current: true,
                    trialDays: 0,
                    allowsPause: false
                })
                .returning({ id: planVersions.id });
            if (!row) throw new Error('published version missing');
            return row.id;
        });
        await expectUntouched();

        // Plan and add-on retired.
        await db.update(planVersions).set({ current: false }).where(eq(planVersions.id, published));
        await db
            .update(addonProducts)
            .set({ retiredAt: new Date(now) })
            .where(eq(addonProducts.versionId, catalog.addonVersionId));
        await expectUntouched();

        // Conditions changed, through their own route.
        const settings = await request(
            'PATCH',
            `/api/v1/admin/platform-settings/${encodeURIComponent(SETTINGS_KEY)}`,
            {
                value: {
                    ...COMMERCIAL_PROPOSAL_DEFAULTS,
                    conditions: {
                        ...COMMERCIAL_PROPOSAL_DEFAULTS.conditions,
                        es: 'Condiciones nuevas.'
                    }
                }
            }
        );
        expect(settings.status).toBe(200);
        await expectUntouched();

        // Expired, then renewed as a second version on the retired plan.
        now = new Date(NOW.getTime() + 60 * DAY);
        expect(await statusOf(id)).toBe('EXPIRED');
        const renewed = await call('POST', `/${id}/versions`);
        expect(renewed.versionNumber).toBe(2);
        const detail = await call('GET', `/${id}`);
        expect(detail.status).toBe('DRAFT');
        // The changes were real: the open draft is warned about each of them.
        expect(detail.warnings.map((warning: { code: string }) => warning.code).sort()).toEqual([
            'COMPLEMENT_RETIRED',
            'CONDITIONS_CHANGED',
            'PLAN_RETIRED'
        ]);
        await call('POST', `/${id}/issue`, { expectedUpdatedAt: renewed.updatedAt });
        expect(await statusOf(id)).toBe('ISSUED');
        const second = await storedVersion(id, 2);
        expect(second.content).toEqual(before.content);
        expect(second.issuedAt).toEqual(now);
        await expectUntouched();

        await call('POST', `/${id}/outcome`, { versionNumber: 2, outcome: 'ACCEPTED' });
        expect(await statusOf(id)).toBe('ACCEPTED');
        await expectUntouched();

        await call('DELETE', `/${id}/outcome`);
        expect(await statusOf(id)).toBe('ISSUED');
        expect(await storedVersion(id, 2)).toEqual(second);
        await expectUntouched();
    });
});

describe('every route of the module without the permission (AC-5.3)', () => {
    /** The answer without what changes on every request. */
    const answer = async (response: Response) => {
        const { metadata: _metadata, ...body } = await response.json();
        return { status: response.status, body };
    };
    const url = (path: string, id: string) => path.replace(':id', id).replace(':number', '1');

    it('reads the routes from the manifest, the newest ones included', () => {
        const paths = routes.map(({ method, path }) => `${method.toUpperCase()} ${path}`);

        expect(paths).toContain(`GET ${proposalsPath}/:id/conversion`);
        expect(paths).toContain(`POST ${proposalsPath}/:id/versions/:number/send`);
        expect(paths.length).toBeGreaterThanOrEqual(15);
    });

    it.each(routes)('$method $path answers 403, the same for a known and an unknown id', async ({
        method,
        path
    }) => {
        const [known] = await getDb().select().from(commercialProposals).limit(1);
        if (!known) throw new Error('proposal missing');
        // Everything except the permission of the module.
        const headers = proposalHeaders({
            id: staffId,
            permissions: Object.values(PermissionEnum).filter(
                (permission) => permission !== PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE
            )
        });
        const body = ['get', 'delete'].includes(method.toLowerCase()) ? undefined : {};

        const existing = await answer(await request(method, url(path, known.id), body, headers));
        const unknown = await answer(await request(method, url(path, randomUUID()), body, headers));

        expect(existing.status).toBe(403);
        expect(existing.body.error.code).toBe('FORBIDDEN');
        expect(unknown).toEqual(existing);
        // The gate is the route's own: it answers before the input is validated.
        const malformed = `${url(path, 'not-a-uuid')}?page=zero&locale=xx`;
        expect(await answer(await request(method, malformed, body, headers))).toEqual(existing);
        const guest = await request(method, url(path, known.id), body, proposalHeaders());
        expect(guest.status).toBe(401);
    });
});

describe('the permission granted to somebody else (AC-5.4)', () => {
    it('works from the next request of a real session that is not SUPER_ADMIN', async () => {
        const db = getDb();
        const harness = createDualInstanceHarness({ app });
        const own = await seedCatalog();
        const [panel] = await db
            .insert(rolePermission)
            .values({ role: RoleEnum.ADMIN, permission: PermissionEnum.ACCESS_PANEL_ADMIN })
            .onConflictDoNothing()
            .returning();
        try {
            const { email, userId } = await harness.createVerifiedUser({ label: 'proposals' });
            await grantRole({ userId, role: RoleEnum.ADMIN });
            const jar = new Jar();
            expect((await harness.signIn({ jar, surface: 'admin', email })).status).toBe(200);
            const create = () =>
                harness.adminApi({
                    jar,
                    path: proposalsPath,
                    method: 'POST',
                    body: draftBody(own.planVersionId)
                });

            expect((await create()).status).toBe(403);

            const grant = await request(
                'POST',
                `/api/v1/admin/users/${userId}/permissions`,
                { permission: PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE, effect: 'grant' },
                proposalHeaders({
                    id: staffId,
                    permissions: [...PROPOSAL_PERMISSIONS, PermissionEnum.PERMISSION_ASSIGN]
                })
            );
            expect(grant.status).toBeLessThan(300);

            const created = await create();
            expect(created.status).toBe(201);
            const { data } = await created.json();
            const issued = await harness.adminApi({
                jar,
                path: `${proposalsPath}/${data.id}/issue`,
                method: 'POST',
                body: { expectedUpdatedAt: data.updatedAt }
            });
            expect(issued.status).toBe(200);
            const version = await storedVersion(data.id, 1);
            expect(version).toMatchObject({ status: 'ISSUED', issuedBy: userId });
            // The grant is the user's own, so no role was widened.
            expect(
                await db.select().from(userPermission).where(eq(userPermission.userId, userId))
            ).toHaveLength(1);
        } finally {
            await own.retire();
            if (panel) {
                await db
                    .delete(rolePermission)
                    .where(
                        and(
                            eq(rolePermission.role, RoleEnum.ADMIN),
                            eq(rolePermission.permission, PermissionEnum.ACCESS_PANEL_ADMIN)
                        )
                    );
            }
        }
    });
});
