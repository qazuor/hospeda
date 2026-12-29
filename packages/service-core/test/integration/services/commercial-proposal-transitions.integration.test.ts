/**
 * HOS-3289 against a real database: a new version copies the latest issued
 * version, two simultaneous requests create one draft (AC-4.2), and an answer
 * on a version that is no longer the latest is refused (AC-4.5).
 */
import { randomUUID } from 'node:crypto';
import {
    commercialProposals,
    commercialProposalVersions,
    desc,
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
            email: `transitions-${randomUUID()}@example.com`,
            displayName: 'Transitions staff',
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
        .values({
            vertical: 'accommodation',
            slug: `transitions-${randomUUID()}`,
            name: 'Transitions plan'
        })
        .returning();
    if (!plan) throw new Error('plan fixture missing');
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
    // An issued version cannot be deleted (trigger 076), and the list suites
    // count every proposal, so wipe the committed rows this file created.
    await getServiceTestDb().execute(
        sql`TRUNCATE commercial_proposal_document, commercial_proposal_version, commercial_proposal CASCADE`
    );
    await closeServiceTestPool();
});

const PDF = new Uint8Array(Buffer.from('hospeda-proposal-pdf'));

function service(
    overrides: Partial<CommercialProposalServiceOptions> = {}
): CommercialProposalService {
    const catalogModel = new ProposalCatalogModel();
    return new CommercialProposalService(
        {},
        {
            catalogReader: {
                readCatalog: async () =>
                    buildProposalCatalog({
                        planVersions: await catalogModel.findQuotablePlanVersions(),
                        addonVersions: await catalogModel.findSellableAddonVersions()
                    }),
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
            renderer: { render: async () => PDF },
            ...overrides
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

async function createAndIssue(): Promise<{ id: string }> {
    const created = await service().create({ actor, ...body() });
    if (!created.data) throw new Error(created.error?.reason ?? created.error?.message);
    const issued = await service().issue({
        actor,
        id: created.data.id,
        expectedUpdatedAt: created.data.updatedAt.toISOString()
    });
    if (!issued.data) throw new Error(issued.error?.reason ?? issued.error?.message);
    return { id: created.data.id };
}

const findVersions = (id: string) =>
    getServiceTestDb()
        .select()
        .from(commercialProposalVersions)
        .where(eq(commercialProposalVersions.proposalId, id))
        .orderBy(desc(commercialProposalVersions.versionNumber));

const findProposal = async (id: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(commercialProposals)
        .where(eq(commercialProposals.id, id));
    return row;
};

describe('commercial proposal transitions', () => {
    it('opens a new version as a draft copy of the latest issued one', async () => {
        const { id } = await createAndIssue();

        const result = await service().createVersion({ actor, id });

        expect(result.data?.versionNumber).toBe(2);
        const versions = await findVersions(id);
        expect(versions.map((version) => version.versionNumber)).toEqual([2, 1]);
        const draft = versions[0];
        const issued = versions[1];
        if (!draft || !issued) throw new Error('versions missing');
        expect(draft).toMatchObject({
            status: 'DRAFT',
            locale: issued.locale,
            recipientName: issued.recipientName,
            recipientEmail: issued.recipientEmail,
            recipientCompany: issued.recipientCompany,
            amountMinor: issued.amountMinor,
            cycle: issued.cycle,
            paymentMethod: issued.paymentMethod,
            validityDays: issued.validityDays,
            conditionsText: issued.conditionsText,
            content: issued.content
        });
        expect(issued.status).toBe('ISSUED');
        expect((await findProposal(id))?.outcome).toBeNull();
        expect((await findProposal(id))?.lastActivityAt).toEqual(NOW);
    });

    it('refuses a second version while a draft is open, and two simultaneous requests create one draft', async () => {
        const { id } = await createAndIssue();

        const results = await Promise.all([
            service().createVersion({ actor, id }),
            service().createVersion({ actor, id })
        ]);

        expect(results.filter((result) => result.data !== undefined)).toHaveLength(1);
        const loser = results.find((result) => result.data === undefined);
        expect(loser?.error?.reason).toBe('PROPOSAL_DRAFT_EXISTS');
        expect(
            (await findVersions(id)).filter((version) => version.status === 'DRAFT')
        ).toHaveLength(1);

        // A third attempt also answers PROPOSAL_DRAFT_EXISTS.
        const third = await service().createVersion({ actor, id });
        expect(third.error?.reason).toBe('PROPOSAL_DRAFT_EXISTS');
    });

    it('refuses an answer on a version that is no longer the latest', async () => {
        const { id } = await createAndIssue();
        await service().createVersion({ actor, id });
        const draft = (await findVersions(id))[0];
        if (!draft) throw new Error('draft missing');
        await service().issue({ actor, id, expectedUpdatedAt: draft.updatedAt.toISOString() });

        const result = await service().setOutcome({
            actor,
            id,
            versionNumber: 1,
            outcome: 'ACCEPTED'
        });

        expect(result.error?.reason).toBe('PROPOSAL_NOT_LATEST_VERSION');
        expect((await findProposal(id))?.outcome).toBeNull();
    });

    it('stores the answer on the latest version and clears it on undo', async () => {
        const { id } = await createAndIssue();

        const accepted = await service().setOutcome({
            actor,
            id,
            versionNumber: 1,
            outcome: 'ACCEPTED',
            note: 'De acuerdo'
        });

        expect(accepted.data).toEqual({ id, number: expect.any(Number), versionNumber: 1 });
        expect(await findProposal(id)).toMatchObject({
            outcome: 'ACCEPTED',
            outcomeNote: 'De acuerdo',
            outcomeAt: NOW,
            outcomeBy: actor.id
        });

        const again = await service().setOutcome({
            actor,
            id,
            versionNumber: 1,
            outcome: 'REJECTED'
        });
        expect(again.error?.reason).toBe('PROPOSAL_OUTCOME_ALREADY_SET');

        const cleared = await service().clearOutcome({ actor, id });
        expect(cleared.data).toEqual({ id, number: expect.any(Number), versionNumber: 1 });
        expect(await findProposal(id)).toMatchObject({
            outcome: null,
            outcomeVersionId: null,
            outcomeNote: null,
            outcomeAt: null,
            outcomeBy: null
        });

        const undo = await service().clearOutcome({ actor, id });
        expect(undo.error?.reason).toBe('PROPOSAL_NO_OUTCOME');
    });

    it('opens a new version without clearing the recorded answer', async () => {
        const { id } = await createAndIssue();
        const accepted = await service().setOutcome({
            actor,
            id,
            versionNumber: 1,
            outcome: 'ACCEPTED'
        });
        expect(accepted.data).toBeDefined();

        const versioned = await service().createVersion({ actor, id });

        expect(versioned.data?.versionNumber).toBe(2);
        // Opening a draft does not clear the answer; issuing clears it.
        expect((await findProposal(id))?.outcome).toBe('ACCEPTED');
    });
});
