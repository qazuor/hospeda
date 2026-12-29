/**
 * HOS-3287 against a real database: a draft is created, saved and discarded in
 * one transaction, writing only proposal rows (AC-1.1, AC-1.2), and two tabs
 * saving the same draft keep the first save (AC-1.9).
 */
import { randomUUID } from 'node:crypto';
import {
    CommercialProposalVersionModel,
    commercialProposals,
    commercialProposalVersions,
    eq,
    ProposalCatalogModel,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    sql,
    users
} from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_DEFAULTS,
    CommercialProposalDraftInputSchema,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    CommercialProposalService,
    type CommercialProposalServiceOptions
} from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import {
    buildProposalCatalog,
    toProposalPlanVersion
} from '../../../src/services/commercial-proposal/proposal-catalog.js';
import type { Actor } from '../../../src/types/index.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { nextPlanVersionRank } from './support/plan-version-rank.js';

const NOW = new Date('2026-03-17T02:30:00.000Z');

let actor: Actor;
let planVersionId: string;

async function seedUser(): Promise<string> {
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `drafts-${randomUUID()}@example.com`,
            displayName: 'Drafts',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('user fixture missing');
    return user.id;
}

beforeAll(async () => {
    const db = getServiceTestDb();
    actor = {
        id: await seedUser(),
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
    };
    const [plan] = await db
        .insert(plans)
        .values({ vertical: 'accommodation', slug: `drafts-${randomUUID()}`, name: 'Drafts plan' })
        .returning();
    if (!plan) throw new Error('plan fixture missing');
    // A version and its grants are only writable in one transaction.
    planVersionId = await db.transaction(async (tx) => {
        const [version] = await tx
            .insert(planVersions)
            .values({
                planId: plan.id,
                vertical: 'accommodation',
                rank: nextPlanVersionRank(),
                sellable: true,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning();
        if (!version) throw new Error('version fixture missing');
        await tx
            .insert(planVersionEntitlements)
            .values({ planVersionId: version.id, key: 'publish_accommodations' });
        await tx
            .insert(planVersionLimits)
            .values({ planVersionId: version.id, key: 'max_accommodations', value: 3 });
        return version.id;
    });
});

afterAll(async () => {
    await getServiceTestDb()
        .update(planVersions)
        .set({ current: false })
        .where(eq(planVersions.id, planVersionId));
    // These tests commit, and the next file of this worker shares its database
    // (the list suite counts every proposal). TRUNCATE passes the trigger that
    // forbids deleting an issued version.
    await getServiceTestDb().execute(sql`TRUNCATE TABLE commercial_proposal CASCADE`);
    await closeServiceTestPool();
});

/** The service over the real catalog; `beforeCatalog` delays its read. */
function service(
    overrides: Partial<CommercialProposalServiceOptions> & {
        readonly beforeCatalog?: () => Promise<void>;
    } = {}
): CommercialProposalService {
    const catalogModel = new ProposalCatalogModel();
    const { beforeCatalog, ...options } = overrides;
    return new CommercialProposalService(
        {},
        {
            catalogReader: {
                readCatalog: async () => {
                    await beforeCatalog?.();
                    return buildProposalCatalog({
                        planVersions: await catalogModel.findQuotablePlanVersions(),
                        addonVersions: await catalogModel.findSellableAddonVersions()
                    });
                },
                readPlanVersion: async (input) => {
                    const row = await catalogModel.findPlanVersion(input);
                    return row && toProposalPlanVersion({ row });
                },
                readPlanVersions: async (input) => {
                    const rows = await catalogModel.findPlanVersions(input);
                    return rows.map((row) => toProposalPlanVersion({ row }));
                }
            },
            labelResolver: {
                planName: ({ fallback }) => fallback,
                entitlementLabel: ({ key }) => key,
                limitLabel: ({ key }) => key,
                addonName: ({ fallback }) => fallback
            },
            settingsReader: { getProposalDefaults: async () => COMMERCIAL_PROPOSAL_DEFAULTS },
            clock: () => NOW,
            ...options
        }
    );
}

const body = (amountMinor = 2500) =>
    CommercialProposalDraftInputSchema.parse({
        recipientName: 'Ana',
        recipientEmail: 'nobody-has-this-account@example.com',
        locale: 'es',
        lines: [
            {
                vertical: 'accommodation',
                planVersionId,
                entitlements: [{ key: 'publish_accommodations', quota: null }],
                limits: [{ key: 'max_accommodations', value: 3 }]
            }
        ],
        amountMinor,
        cycle: 'monthly',
        paymentMethod: 'MANUAL',
        validityDays: 30,
        conditions: 'keep'
    });

/** Row count of every table of the database. */
async function countAllRows(): Promise<Record<string, number>> {
    const db = getServiceTestDb();
    const tables = await db.execute(
        sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
    );
    const counts: Record<string, number> = {};
    for (const { tablename } of tables.rows as { tablename: string }[]) {
        const result = await db.execute(
            sql.raw(`SELECT count(*)::int AS total FROM "${tablename}"`)
        );
        counts[tablename] = (result.rows[0] as { total: number }).total;
    }
    return counts;
}

const findProposal = async (id: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(commercialProposals)
        .where(eq(commercialProposals.id, id));
    return row;
};

const findVersions = (id: string) =>
    getServiceTestDb()
        .select()
        .from(commercialProposalVersions)
        .where(eq(commercialProposalVersions.proposalId, id))
        .orderBy(commercialProposalVersions.versionNumber);

async function createOne(): Promise<{ id: string; updatedAt: string }> {
    const created = await service().create({ actor, ...body() });
    if (!created.data) throw new Error(created.error?.reason ?? created.error?.message);
    return { id: created.data.id, updatedAt: created.data.updatedAt.toISOString() };
}

describe('commercial proposal drafts', () => {
    it('creates a proposal and its draft, and no other row anywhere', async () => {
        const before = await countAllRows();

        const created = await service().create({ actor, ...body() });

        const after = await countAllRows();
        const grown = Object.entries(after)
            .filter(([table, total]) => total !== before[table])
            .map(([table, total]) => [table, total - (before[table] ?? 0)]);
        expect(Object.fromEntries(grown)).toEqual({
            commercial_proposal: 1,
            commercial_proposal_version: 1
        });
        const id = created.data?.id ?? '';
        expect(await findProposal(id)).toMatchObject({
            linkedUserId: null,
            lastActivityAt: NOW,
            createdBy: actor.id
        });
        expect(created.data?.number).toEqual(expect.any(Number));
        const [version] = await findVersions(id);
        expect(version).toMatchObject({
            versionNumber: 1,
            status: 'DRAFT',
            validityDays: 30,
            updatedAt: created.data?.updatedAt
        });
    });

    it('rolls the proposal back when the draft cannot be written', async () => {
        const failing = new CommercialProposalVersionModel();
        failing.insertDraft = async () => {
            throw new Error('boom');
        };
        const before = await countAllRows();

        const result = await service({ versionModel: failing }).create({ actor, ...body() });

        expect(result.error?.code).toBe('INTERNAL_ERROR');
        expect(await countAllRows()).toEqual(before);
    });

    it('refuses a deleted account', async () => {
        const deleted = await seedUser();
        await getServiceTestDb().update(users).set({ deletedAt: NOW }).where(eq(users.id, deleted));

        const result = await service().create({ actor, ...body(), linkedUserId: deleted });

        expect(result.error?.reason).toBe('PROPOSAL_USER_NOT_FOUND');
    });

    it('refuses a save with the date of an earlier save and keeps the first', async () => {
        const { id, updatedAt } = await createOne();
        const save = (amountMinor: number) =>
            service().saveDraft({
                actor,
                id,
                ...body(amountMinor),
                expectedUpdatedAt: updatedAt
            });

        const first = await save(1111);
        const second = await save(2222);

        expect(first.data?.updatedAt.toISOString()).not.toBe(updatedAt);
        expect(second.error?.reason).toBe('PROPOSAL_DRAFT_CHANGED');
        expect((await findVersions(id))[0]?.amountMinor).toBe(1111);
    });

    it('lets one of two simultaneous saves of the same draft through', async () => {
        const { id, updatedAt } = await createOne();
        // Both saves pass the unlocked check before either one takes the lock.
        let arrived = 0;
        let release: () => void = () => {};
        const both = new Promise<void>((resolve) => {
            release = resolve;
        });
        const beforeCatalog = async () => {
            arrived += 1;
            if (arrived === 2) release();
            await both;
        };
        const tabs = service({ beforeCatalog });

        const results = await Promise.all(
            [1111, 2222].map((amountMinor) =>
                tabs.saveDraft({ actor, id, ...body(amountMinor), expectedUpdatedAt: updatedAt })
            )
        );

        const winner = results.findIndex((result) => result.data !== undefined);
        expect(results.filter((result) => result.data !== undefined)).toHaveLength(1);
        expect(results[1 - winner]?.error?.reason).toBe('PROPOSAL_DRAFT_CHANGED');
        expect((await findVersions(id))[0]?.amountMinor).toBe([1111, 2222][winner]);
    });

    it('deletes a never issued proposal when its draft is discarded', async () => {
        const { id } = await createOne();

        const result = await service().discardDraft({ actor, id });

        expect(result.data?.proposalDeleted).toBe(true);
        expect(await findProposal(id)).toBeUndefined();
        expect(await findVersions(id)).toEqual([]);
    });

    it('goes back to the issued version when a later draft is discarded', async () => {
        const { id } = await createOne();
        const db = getServiceTestDb();
        const issuedAt = new Date('2026-03-01T12:00:00.000Z');
        const [first] = await findVersions(id);
        if (!first) throw new Error('draft missing');
        await db
            .update(commercialProposalVersions)
            .set({ status: 'ISSUED', validUntil: '2026-04-01', issuedAt, issuedBy: actor.id })
            .where(eq(commercialProposalVersions.id, first.id));
        const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = first;
        await db.insert(commercialProposalVersions).values({ ...copy, versionNumber: 2 });

        const result = await service().discardDraft({ actor, id });

        expect(result.data).toEqual({ proposalDeleted: false, versionNumber: 2 });
        expect((await findProposal(id))?.lastActivityAt).toEqual(NOW);
        expect((await findVersions(id)).map((version) => version.status)).toEqual(['ISSUED']);
    });
});
