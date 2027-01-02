/**
 * HOS-3328 through the API: the agreement data of an accepted proposal. Both
 * permissions are required, reading it writes nothing, and the refusals follow
 * the error contract (AC-6.1, AC-6.2, AC-6.3, AC-6.6).
 */
import { randomUUID } from 'node:crypto';
import {
    agreements,
    commercialProposals,
    commercialProposalVersions,
    eq,
    getDb,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    sql,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createProposalApp,
    draftBody,
    PROPOSAL_PERMISSIONS,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

const CONVERT_PERMISSIONS = [...PROPOSAL_PERMISSIONS, PermissionEnum.BILLING_MANAGE_AGREEMENTS];

describe('commercial proposal conversion', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const send = async (method: string, path: string, body?: unknown) => {
        const response = await app.request(`${proposalsPath}${path}`, {
            method,
            headers: proposalHeaders({ id: staffId }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        expect(response.status).toBeLessThan(300);
        return (await response.json()).data;
    };

    const convert = (
        id: string,
        permissions: readonly PermissionEnum[] | null = CONVERT_PERMISSIONS
    ) =>
        app.request(`${proposalsPath}/${id}/conversion`, {
            headers: proposalHeaders(permissions ? { id: staffId, permissions } : undefined)
        });

    const issued = async (overrides: Record<string, unknown> = {}): Promise<string> => {
        const created = await send('POST', '', draftBody(catalog.planVersionId, overrides));
        await send('POST', `/${created.id}/issue`, { expectedUpdatedAt: created.updatedAt });
        return created.id;
    };

    const accepted = async (overrides: Record<string, unknown> = {}): Promise<string> => {
        const id = await issued(overrides);
        await send('POST', `/${id}/outcome`, { versionNumber: 1, outcome: 'ACCEPTED' });
        return id;
    };

    const reasonOf = async (response: Response) => {
        const { error } = await response.json();
        return { status: response.status, code: error.code, reason: error.reason };
    };

    /** Everything a conversion could be tempted to write. */
    const snapshot = async (id: string) => {
        const db = getDb();
        const count = async (table: typeof users | typeof plans | typeof agreements) =>
            (await db.select({ total: sql<string>`count(*)` }).from(table))[0]?.total;
        return {
            proposal: await db
                .select()
                .from(commercialProposals)
                .where(eq(commercialProposals.id, id)),
            versions: await db
                .select()
                .from(commercialProposalVersions)
                .where(eq(commercialProposalVersions.proposalId, id)),
            users: await count(users),
            plans: await count(plans),
            agreements: await count(agreements)
        };
    };

    it('hands out the accepted version uncached and writes nothing', async () => {
        const id = await accepted({
            recipientCompany: 'Cabañas del Río',
            items: ['Alta asistida']
        });
        const before = await snapshot(id);

        const response = await convert(id);

        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const { data } = await response.json();
        expect(data).toMatchObject({
            id,
            versionNumber: 1,
            customer: {
                linkedUserId: null,
                recipientEmail: 'zulema@example.test',
                recipientName: 'Zulema Quiroga'
            },
            tradeName: 'Cabañas del Río',
            items: ['Alta asistida'],
            amountMinor: 2_500_000,
            currency: 'ARS',
            cycle: 'monthly',
            paymentMethod: 'MANUAL',
            priceAgeDays: 0,
            problems: []
        });
        expect(data.lines).toHaveLength(1);
        expect(data.lines[0]).toMatchObject({
            vertical: 'accommodation',
            planVersionId: catalog.planVersionId,
            limits: [expect.objectContaining({ key: 'max_accommodations', value: 4 })]
        });
        expect(await snapshot(id)).toEqual(before);
    });

    it('requires both permissions, and answers the same for an unknown id', async () => {
        const id = await accepted();
        const only = (permission: PermissionEnum) => [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            permission
        ];

        for (const permissions of [
            only(PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE),
            only(PermissionEnum.BILLING_MANAGE_AGREEMENTS)
        ]) {
            const existing = await reasonOf(await convert(id, permissions));
            expect(existing).toMatchObject({ status: 403, code: 'FORBIDDEN' });
            expect(await reasonOf(await convert(randomUUID(), permissions))).toEqual(existing);
        }
        expect((await convert(id, null)).status).toBe(401);
    });

    it('answers 403, 400, 404 and 409 in the order of the contract', async () => {
        expect((await convert('not-a-uuid', PROPOSAL_PERMISSIONS)).status).toBe(403);
        expect((await convert('not-a-uuid')).status).toBe(400);
        expect(await reasonOf(await convert(randomUUID()))).toMatchObject({
            status: 404,
            reason: 'PROPOSAL_NOT_FOUND'
        });
        expect(await reasonOf(await convert(await issued()))).toEqual({
            status: 409,
            code: 'ALREADY_EXISTS',
            reason: 'PROPOSAL_NOT_ACCEPTED'
        });

        const reopened = await accepted();
        await send('POST', `/${reopened}/versions`);
        expect(await reasonOf(await convert(reopened))).toMatchObject({
            status: 409,
            reason: 'PROPOSAL_DRAFT_EXISTS'
        });
    });

    it.each([
        ['takes Tourist VIP away', true],
        ['adds Tourist VIP', false]
    ])('keeps what was quoted when a newer version %s', async (_, quotedVip) => {
        const db = getDb();
        const [plan] = await db
            .insert(plans)
            .values({
                vertical: 'accommodation',
                slug: `proposal-quoted-${randomUUID()}`,
                name: 'Quoted plan'
            })
            .returning();
        if (!plan) throw new Error('plan fixture missing');
        const rank = 700_000_000 + Math.floor(Math.random() * 1_000_000);
        const publish = async (inheritsTouristVip: boolean, keys: readonly string[]) =>
            db.transaction(async (tx) => {
                await tx
                    .update(planVersions)
                    .set({ current: false })
                    .where(eq(planVersions.planId, plan.id));
                const [row] = await tx
                    .insert(planVersions)
                    .values({
                        planId: plan.id,
                        vertical: 'accommodation',
                        rank,
                        sellable: true,
                        current: true,
                        trialDays: 0,
                        allowsPause: false,
                        inheritsTouristVip
                    })
                    .returning();
                if (!row) throw new Error('version fixture missing');
                await tx
                    .insert(planVersionEntitlements)
                    .values(keys.map((key) => ({ planVersionId: row.id, key })));
                await tx
                    .insert(planVersionLimits)
                    .values({ planVersionId: row.id, key: 'max_accommodations', value: 3 });
                return row;
            });
        const v1 = await publish(quotedVip, ['publish_accommodations', 'recover_own_listing']);
        const created = await send('POST', '', draftBody(v1.id));
        await send('POST', `/${created.id}/issue`, { expectedUpdatedAt: created.updatedAt });
        await send('POST', `/${created.id}/outcome`, { versionNumber: 1, outcome: 'ACCEPTED' });
        await publish(!quotedVip, ['publish_accommodations', 'activate_trial']);

        const { data } = await (await convert(created.id)).json();

        expect(data.quotedPlans).toEqual([
            {
                planVersionId: v1.id,
                inheritsTouristVip: quotedVip,
                entitlements: [{ key: 'recover_own_listing', quota: null }],
                limits: []
            }
        ]);
        await db
            .update(planVersions)
            .set({ current: false })
            .where(eq(planVersions.planId, plan.id));
    });

    // Last: it retires the catalog the others quote.
    it('still converts once the plan is retired, naming the line', async () => {
        const id = await accepted();
        await catalog.retire();

        const { data } = await (await convert(id)).json();

        expect(data.problems).toEqual([{ code: 'PLAN_RETIRED', path: 'lines.0' }]);
    });
});
