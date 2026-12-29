/**
 * HOS-3288 against a real database: issuing a draft freezes it with its PDF in
 * one transaction (AC-2.1, AC-2.2), two issues leave one issued version, a
 * draft changed during the render is refused, issuing clears a previous answer
 * and the stored bytes survive a plan rename unchanged (AC-2.3).
 */
import { createHash, randomUUID } from 'node:crypto';
import {
    commercialProposalDocuments,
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
let planId: string;

async function seedUser(): Promise<string> {
    const [user] = await getServiceTestDb()
        .insert(users)
        .values({
            email: `issue-${randomUUID()}@example.com`,
            displayName: 'Issue staff',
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
        .values({ vertical: 'accommodation', slug: `issue-${randomUUID()}`, name: 'Issue plan' })
        .returning();
    if (!plan) throw new Error('plan fixture missing');
    planId = plan.id;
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

/** The service over the real catalog and a fake renderer. */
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

/** Bytes derived from the frozen content, so a re-render would show. */
const PDF = new Uint8Array(Buffer.from('hospeda-proposal-pdf'));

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

async function createOne(): Promise<{ id: string; updatedAt: string }> {
    const created = await service().create({ actor, ...body() });
    if (!created.data) throw new Error(created.error?.reason ?? created.error?.message);
    return { id: created.data.id, updatedAt: created.data.updatedAt.toISOString() };
}

const findVersions = (id: string) =>
    getServiceTestDb()
        .select()
        .from(commercialProposalVersions)
        .where(eq(commercialProposalVersions.proposalId, id))
        .orderBy(commercialProposalVersions.versionNumber);

const findProposal = async (id: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(commercialProposals)
        .where(eq(commercialProposals.id, id));
    return row;
};

const findDocument = async (versionId: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(commercialProposalDocuments)
        .where(eq(commercialProposalDocuments.versionId, versionId));
    return row;
};

describe('commercial proposal issue', () => {
    it('freezes the version and stores its PDF with the matching hash in one transaction', async () => {
        const { id, updatedAt } = await createOne();

        const result = await service().issue({ actor, id, expectedUpdatedAt: updatedAt });

        expect(result.data?.versionNumber).toBe(1);
        const [version] = await findVersions(id);
        if (!version) throw new Error('version missing');
        expect(version).toMatchObject({
            status: 'ISSUED',
            issuedAt: NOW,
            issuedBy: actor.id,
            validUntil: '2026-04-15'
        });
        const document = await findDocument(version.id);
        expect(document).toBeTruthy();
        expect(document?.byteSize).toBe(PDF.byteLength);
        expect(document?.sha256).toBe(createHash('sha256').update(PDF).digest('hex'));
        expect(Buffer.from(document?.pdf as Buffer).equals(Buffer.from(PDF))).toBe(true);
        expect((await findProposal(id))?.lastActivityAt).toEqual(NOW);
    });

    it('keeps the draft and writes no document when the renderer fails', async () => {
        const { id, updatedAt } = await createOne();
        const before = await findVersions(id);

        const result = await service({
            renderer: {
                render: async () => {
                    throw new Error('font missing');
                }
            }
        }).issue({ actor, id, expectedUpdatedAt: updatedAt });

        expect(result.error?.code).toBe('INTERNAL_ERROR');
        expect(await findVersions(id)).toEqual(before);
        expect((await findVersions(id))[0]?.status).toBe('DRAFT');
        expect(await findDocument(before[0]?.id ?? '')).toBeUndefined();
    });

    it('lets one of two simultaneous issues through and refuses the other', async () => {
        const { id, updatedAt } = await createOne();
        // Both issues pass the unlocked read before either one takes the lock.
        let arrived = 0;
        let release: () => void = () => {};
        const both = new Promise<void>((resolve) => {
            release = resolve;
        });
        const renderer = {
            render: async () => {
                arrived += 1;
                if (arrived === 2) release();
                await both;
                return PDF;
            }
        };

        const results = await Promise.all(
            [0, 1].map(() =>
                service({ renderer }).issue({ actor, id, expectedUpdatedAt: updatedAt })
            )
        );

        const winners = results.filter((result) => result.data !== undefined);
        expect(winners).toHaveLength(1);
        const loser = results.find((result) => result.data === undefined);
        expect(loser?.error?.reason).toBe('PROPOSAL_NO_DRAFT');
        expect(
            (await findVersions(id)).filter((version) => version.status === 'ISSUED')
        ).toHaveLength(1);
    });

    it('refuses a draft changed while it was rendering', async () => {
        const { id, updatedAt } = await createOne();
        let started: () => void = () => {};
        const rendering = new Promise<void>((resolve) => {
            started = resolve;
        });
        const renderer = {
            render: async () => {
                started();
                await new Promise((resolve) => setTimeout(resolve, 200));
                return PDF;
            }
        };
        const svc = service({ renderer });

        const issuing = svc.issue({ actor, id, expectedUpdatedAt: updatedAt });
        await rendering;
        // Someone else saves the draft while the render is still running.
        await service().saveDraft({ actor, id, ...body(3000), expectedUpdatedAt: updatedAt });

        const result = await issuing;

        expect(result.error?.reason).toBe('PROPOSAL_DRAFT_CHANGED');
        expect((await findVersions(id))[0]).toMatchObject({ status: 'DRAFT', amountMinor: 3000 });
        expect(await findDocument((await findVersions(id))[0]?.id ?? '')).toBeUndefined();
    });

    it('clears a previous answer when a new version is issued', async () => {
        const { id, updatedAt } = await createOne();
        const issued = await service().issue({ actor, id, expectedUpdatedAt: updatedAt });
        const db = getServiceTestDb();
        const [first] = await findVersions(id);
        if (!first) throw new Error('issued version missing');
        await db
            .update(commercialProposals)
            .set({
                outcome: 'ACCEPTED',
                outcomeVersionId: first.id,
                outcomeAt: NOW,
                outcomeBy: actor.id
            })
            .where(eq(commercialProposals.id, id));
        // A second draft, as a "new version" would open.
        const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = first;
        await db.insert(commercialProposalVersions).values({
            ...copy,
            versionNumber: 2,
            status: 'DRAFT',
            validUntil: null,
            issuedAt: null,
            issuedBy: null
        });
        const second = await findVersions(id);
        const draft = second.find((version) => version.status === 'DRAFT');
        if (!draft) throw new Error('draft missing');

        await service().issue({ actor, id, expectedUpdatedAt: draft.updatedAt.toISOString() });

        expect(issued.data?.versionNumber).toBe(1);
        const after = await findProposal(id);
        expect(after).toMatchObject({
            outcome: null,
            outcomeVersionId: null,
            outcomeAt: null,
            outcomeBy: null
        });
    });

    it('keeps the stored bytes and hash when the plan is renamed afterwards', async () => {
        const { id, updatedAt } = await createOne();
        await service().issue({ actor, id, expectedUpdatedAt: updatedAt });
        const [version] = await findVersions(id);
        if (!version) throw new Error('version missing');
        const document = await findDocument(version.id);
        expect(document).toBeTruthy();

        await getServiceTestDb()
            .update(plans)
            .set({ name: 'Renamed plan' })
            .where(eq(plans.id, planId));

        const after = await findDocument(version.id);
        expect(Buffer.from(after?.pdf as Buffer).equals(Buffer.from(document?.pdf as Buffer))).toBe(
            true
        );
        expect(after?.sha256).toBe(document?.sha256);
        expect((await findVersions(id))[0]).toMatchObject({ status: 'ISSUED' });
    });
});
