/** Seeds shared by the commercial proposal list integration files (HOS-3291). */
import {
    agreements,
    commercialProposals,
    commercialProposalVersions,
    type DrizzleClient,
    directEmailMessages,
    eq,
    users
} from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';

export const ACTOR: Actor = {
    id: '00000000-0000-4000-8000-000000000009',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

/** 23:59:59 of 16 March in Argentina. */
export const LAST_SECOND = new Date('2026-03-17T02:59:59.000Z');

export const AT = new Date('2026-03-01T12:00:00.000Z');

function serviceAt(now: Date): CommercialProposalService {
    const unused = {} as never;
    return new CommercialProposalService(
        {},
        {
            renderer: unused,
            catalogReader: unused,
            labelResolver: unused,
            settingsReader: unused,
            clock: () => now
        }
    );
}

export interface VersionSeed {
    readonly validUntil: string | null;
    readonly name?: string;
    readonly company?: string | null;
    readonly email?: string;
}

export interface ProposalSeed {
    readonly versions: readonly VersionSeed[];
    readonly outcome?: 'ACCEPTED' | 'REJECTED';
    readonly erased?: boolean;
    /** Points it at a new agreement. */
    readonly converted?: boolean;
}

/** Inserts an active agreement of a new customer (one active each) and returns its id. */
async function seedAgreement(tx: DrizzleClient, userId: string): Promise<string> {
    const [agreement] = await tx
        .insert(agreements)
        .values({
            customerUserId: await seedUser(tx),
            tradeName: 'Acuerdo convertido',
            status: 'ACTIVE',
            createdBy: userId
        })
        .returning({ id: agreements.id });
    if (!agreement) throw new Error('agreement fixture missing');
    return agreement.id;
}

/** Inserts one proposal; a version without `validUntil` is the draft. */
export async function seedProposal(tx: DrizzleClient, userId: string, seed: ProposalSeed) {
    const [proposal] = await tx
        .insert(commercialProposals)
        .values({ createdBy: userId, lastActivityAt: AT })
        .returning();
    if (!proposal) throw new Error('proposal fixture missing');
    const versionIds: string[] = [];
    for (const [index, version] of seed.versions.entries()) {
        const issuedFields =
            version.validUntil === null
                ? { status: 'DRAFT' as const }
                : {
                      status: 'ISSUED' as const,
                      validUntil: version.validUntil,
                      issuedAt: AT,
                      issuedBy: userId
                  };
        const [row] = await tx
            .insert(commercialProposalVersions)
            .values({
                proposalId: proposal.id,
                versionNumber: index + 1,
                locale: 'es',
                recipientName: version.name ?? 'Persona',
                recipientEmail: version.email ?? 'persona@example.com',
                recipientCompany: version.company ?? null,
                content: {
                    schemaVersion: 1,
                    lines: ['venue', 'accommodation'].map((vertical) => ({
                        vertical: vertical as never,
                        planId: userId,
                        planVersionId: userId,
                        planName: 'x',
                        adjusted: false,
                        entitlements: [],
                        limits: [],
                        complements: []
                    })),
                    items: []
                },
                amountMinor: 2500,
                cycle: 'annual',
                paymentMethod: 'CARD',
                validityDays: 15,
                conditionsText: 'c',
                createdBy: userId,
                ...issuedFields
            })
            .returning();
        if (!row) throw new Error('version fixture missing');
        versionIds.push(row.id);
    }
    const agreementId = seed.converted ? await seedAgreement(tx, userId) : null;
    const patch = {
        ...(seed.outcome
            ? {
                  outcome: seed.outcome,
                  outcomeVersionId: versionIds.at(-1),
                  outcomeAt: AT,
                  outcomeBy: userId
              }
            : {}),
        ...(seed.erased ? { erasedAt: AT } : {}),
        ...(agreementId ? { agreementId, convertedAt: AT, convertedBy: userId } : {})
    };
    if (Object.keys(patch).length > 0) {
        await tx
            .update(commercialProposals)
            .set(patch)
            .where(eq(commercialProposals.id, proposal.id));
    }
    return { id: proposal.id, number: proposal.number, versionIds };
}

export async function seedUser(tx: DrizzleClient): Promise<string> {
    const id = crypto.randomUUID();
    await tx.insert(users).values({
        id,
        email: `staff-${id}@example.com`,
        displayName: 'Staff',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    return id;
}

/** Lists through the service with its clock fixed at `now`. */
export async function listAll(
    tx: DrizzleClient,
    now: Date,
    filters: Parameters<CommercialProposalService['list']>[0]
) {
    const result = await serviceAt(now).list(filters, { tx });
    if (!result.data) throw new Error('list failed');
    return result.data;
}

/** Inserts one email of a proposal version and returns its id. */
export async function seedMessage(
    tx: DrizzleClient,
    userId: string,
    versionId: string,
    at: string
): Promise<string> {
    const [message] = await tx
        .insert(directEmailMessages)
        .values({
            subject: 's',
            bodyJson: {},
            sentBy: userId,
            fromEmail: 'from@example.com',
            replyToEmail: 'reply@example.com',
            idempotencyKey: crypto.randomUUID(),
            commercialProposalVersionId: versionId,
            createdAt: new Date(at)
        })
        .returning();
    if (!message) throw new Error('message fixture missing');
    return message.id;
}
