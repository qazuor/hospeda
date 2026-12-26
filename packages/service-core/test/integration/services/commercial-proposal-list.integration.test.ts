/**
 * HOS-3291 against a real database: the SQL status filter agrees with
 * `resolveProposalStatus` for every status, also at 23:59 and 00:00 of
 * Argentina (AC-4.3), the search takes `%` and `_` literally and pages add up.
 */
import {
    commercialProposals,
    commercialProposalVersions,
    type DrizzleClient,
    directEmailMessages,
    directEmailRecipients,
    eq,
    users
} from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_STATUSES,
    DirectEmailRecipientStatusEnum,
    PermissionEnum,
    RoleEnum
} from '@repo/schemas';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import { resolveProposalStatus } from '../../../src/services/commercial-proposal/proposal-status.js';
import { DIRECT_EMAIL_PENDING_MARKER } from '../../../src/services/direct-email/direct-email-send.helpers.js';
import type { Actor } from '../../../src/types/index.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    withServiceTestTransaction
} from './helpers.js';

const ACTOR: Actor = {
    id: '00000000-0000-4000-8000-000000000009',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

/** 23:59:59 of 16 March and 00:00 of 17 March in Argentina. */
const LAST_SECOND = new Date('2026-03-17T02:59:59.000Z');
const NEXT_DAY = new Date('2026-03-17T03:00:00.000Z');

const AT = new Date('2026-03-01T12:00:00.000Z');

beforeAll(() => {
    getServiceTestDb();
});

afterAll(closeServiceTestPool);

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

interface VersionSeed {
    readonly validUntil: string | null;
    readonly name?: string;
    readonly company?: string | null;
    readonly email?: string;
}

interface ProposalSeed {
    readonly versions: readonly VersionSeed[];
    readonly outcome?: 'ACCEPTED' | 'REJECTED';
    readonly erased?: boolean;
}

/** Inserts one proposal; a version without `validUntil` is the draft. */
async function seedProposal(tx: DrizzleClient, userId: string, seed: ProposalSeed) {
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
    const patch = {
        ...(seed.outcome
            ? {
                  outcome: seed.outcome,
                  outcomeVersionId: versionIds.at(-1),
                  outcomeAt: AT,
                  outcomeBy: userId
              }
            : {}),
        ...(seed.erased ? { erasedAt: AT } : {})
    };
    if (Object.keys(patch).length > 0) {
        await tx
            .update(commercialProposals)
            .set(patch)
            .where(eq(commercialProposals.id, proposal.id));
    }
    return { id: proposal.id, number: proposal.number, versionIds };
}

async function seedUser(tx: DrizzleClient): Promise<string> {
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

/** One proposal per case of the precedence table. */
async function seedCases(tx: DrizzleClient, userId: string) {
    const issued = (validUntil: string): VersionSeed => ({ validUntil });
    const draft: VersionSeed = { validUntil: null };
    const cases = {
        neverIssued: { versions: [draft] },
        draftOverExpired: { versions: [issued('2026-01-01'), draft] },
        draftOverAccepted: { versions: [issued('2026-03-16'), draft], outcome: 'ACCEPTED' },
        live: { versions: [issued('2026-03-16')] },
        renewedShorter: { versions: [issued('2027-01-01'), issued('2026-03-15')] },
        accepted: { versions: [issued('2026-01-01')], outcome: 'ACCEPTED' },
        rejected: { versions: [issued('2026-03-16')], outcome: 'REJECTED' },
        erased: { versions: [issued('2026-03-16')], outcome: 'ACCEPTED', erased: true },
        erasedDraft: { versions: [draft], erased: true }
    } as const satisfies Record<string, ProposalSeed>;

    const ids = new Map<string, string>();
    for (const [name, seed] of Object.entries(cases)) {
        ids.set((await seedProposal(tx, userId, seed)).id, name);
    }
    return ids;
}

const EXPECTED_AT_LAST_SECOND = {
    neverIssued: 'DRAFT',
    draftOverExpired: 'DRAFT',
    draftOverAccepted: 'DRAFT',
    live: 'ISSUED',
    renewedShorter: 'EXPIRED',
    accepted: 'ACCEPTED',
    rejected: 'REJECTED',
    erased: 'ERASED',
    erasedDraft: 'ERASED'
};

async function listAll(
    tx: DrizzleClient,
    now: Date,
    filters: Parameters<CommercialProposalService['list']>[0]
) {
    const result = await serviceAt(now).list(filters, { tx });
    if (!result.data) throw new Error('list failed');
    return result.data;
}

describe('commercial proposal list - status filter', () => {
    it.each([
        ['23:59 of the last day', LAST_SECOND, EXPECTED_AT_LAST_SECOND],
        ['00:00 of the next day', NEXT_DAY, { ...EXPECTED_AT_LAST_SECOND, live: 'EXPIRED' }]
    ])('matches resolveProposalStatus at %s', async (_name, now, expected) => {
        await withServiceTestTransaction(async (tx) => {
            const names = await seedCases(tx, await seedUser(tx));

            const all = await listAll(tx, now, { actor: ACTOR, pageSize: 100 });
            const shown = Object.fromEntries(
                all.items.map((item) => [names.get(item.id), item.status])
            );
            expect(shown).toEqual(expected);

            // The status shown is the pure function over every stored version.
            for (const item of all.items) {
                const [proposal] = await tx
                    .select()
                    .from(commercialProposals)
                    .where(eq(commercialProposals.id, item.id));
                const versions = await tx
                    .select()
                    .from(commercialProposalVersions)
                    .where(eq(commercialProposalVersions.proposalId, item.id));
                if (!proposal) throw new Error('proposal missing');
                expect(resolveProposalStatus({ proposal, versions, now }).status).toBe(item.status);
            }

            for (const status of COMMERCIAL_PROPOSAL_STATUSES) {
                const page = await listAll(tx, now, { actor: ACTOR, status, pageSize: 100 });
                const wanted = Object.entries(expected)
                    .filter(([, value]) => value === status)
                    .map(([name]) => name)
                    .sort();
                expect([status, page.items.map((item) => names.get(item.id)).sort()]).toEqual([
                    status,
                    wanted
                ]);
                expect(page.total).toBe(wanted.length);
            }
        });
    });
});

describe('commercial proposal list - row', () => {
    it('shows the latest version, the issued validity and the last email of any version', async () => {
        await withServiceTestTransaction(async (tx) => {
            const userId = await seedUser(tx);
            const seeded = await seedProposal(tx, userId, {
                versions: [
                    { validUntil: '2026-03-16', name: 'Vieja' },
                    { validUntil: null, name: 'Nueva', company: 'Empresa' }
                ]
            });
            const send = async (versionId: string, at: string, error: string | null) => {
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
                await tx.insert(directEmailRecipients).values({
                    messageId: message.id,
                    email: 'persona@example.com',
                    optOutToken: crypto.randomUUID(),
                    status: error
                        ? DirectEmailRecipientStatusEnum.FAILED
                        : DirectEmailRecipientStatusEnum.SENT,
                    errorMessage: error
                });
            };
            await send(seeded.versionIds[1] as string, '2026-03-02T10:00:00.000Z', null);
            await send(
                seeded.versionIds[0] as string,
                '2026-03-03T10:00:00.000Z',
                DIRECT_EMAIL_PENDING_MARKER
            );

            const page = await listAll(tx, LAST_SECOND, { actor: ACTOR });

            expect(page.items).toHaveLength(1);
            expect(page.items[0]).toMatchObject({
                id: seeded.id,
                number: seeded.number,
                recipientName: 'Nueva',
                recipientCompany: 'Empresa',
                recipientEmail: 'persona@example.com',
                verticals: ['venue', 'accommodation'],
                amountMinor: 2500,
                currency: 'ARS',
                cycle: 'annual',
                versionNumber: 2,
                status: 'DRAFT',
                validUntil: '2026-03-16',
                lastSentAt: new Date('2026-03-03T10:00:00.000Z'),
                lastSendStatus: 'unknown',
                erasedAt: null
            });
        });
    });

    it('has no send date or status before any email', async () => {
        await withServiceTestTransaction(async (tx) => {
            await seedProposal(tx, await seedUser(tx), { versions: [{ validUntil: null }] });

            const page = await listAll(tx, LAST_SECOND, { actor: ACTOR });

            expect(page.items[0]).toMatchObject({
                lastSentAt: null,
                lastSendStatus: null,
                validUntil: null
            });
        });
    });
});

describe('commercial proposal list - search and pages', () => {
    async function seedSearch(tx: DrizzleClient) {
        const userId = await seedUser(tx);
        const percent = await seedProposal(tx, userId, {
            versions: [{ validUntil: null, name: 'Cien% Real', email: 'uno@example.com' }]
        });
        const underscore = await seedProposal(tx, userId, {
            versions: [{ validUntil: null, company: 'Hotel a_b', email: 'dos@example.com' }]
        });
        const plain = await seedProposal(tx, userId, {
            versions: [
                { validUntil: '2026-03-16', name: 'Antes', email: 'antes@example.com' },
                { validUntil: null, name: 'Cienx Real axb', email: 'tres@example.com' }
            ]
        });
        return { percent, underscore, plain };
    }

    it('matches name, company and email of the latest version, with % and _ literal', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { percent, underscore, plain } = await seedSearch(tx);
            const search = async (q: string) =>
                (await listAll(tx, LAST_SECOND, { actor: ACTOR, q })).items.map((item) => item.id);

            expect(await search('%')).toEqual([percent.id]);
            expect(await search('_')).toEqual([underscore.id]);
            expect(await search('cien% real')).toEqual([percent.id]);
            expect(await search('TRES@EXAMPLE')).toEqual([plain.id]);
            expect(await search('Antes')).toEqual([]);
            expect(await search('  ')).toEqual([plain.id, underscore.id, percent.id]);
        });
    });

    it('matches a number written as 42 or P-0042', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { underscore } = await seedSearch(tx);
            const padded = String(underscore.number).padStart(4, '0');
            for (const q of [String(underscore.number), padded, `P-${padded}`, `p-${padded}`]) {
                const page = await listAll(tx, LAST_SECOND, { actor: ACTOR, q });
                expect([q, page.items.map((item) => item.id)]).toEqual([q, [underscore.id]]);
            }
            const huge = await listAll(tx, LAST_SECOND, { actor: ACTOR, q: '99999999999' });
            expect(huge.items).toEqual([]);
        });
    });

    it('returns the newest first and the total of the filtered list on every page', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { percent, underscore, plain } = await seedSearch(tx);
            const pageOf = async (page: number) => {
                const found = await listAll(tx, LAST_SECOND, { actor: ACTOR, page, pageSize: 2 });
                return [found.items.map((item) => item.id), found.total, found.page];
            };

            expect(await pageOf(1)).toEqual([[plain.id, underscore.id], 3, 1]);
            expect(await pageOf(2)).toEqual([[percent.id], 3, 2]);
            expect(await pageOf(3)).toEqual([[], 3, 3]);
        });
    });

    it('reads a page in one query, and counts apart only past the end', async () => {
        const statements: string[] = [];
        const db = drizzle({
            client: getServiceTestPool(),
            logger: { logQuery: (query: string) => statements.push(query) }
        });
        const rollback = new Error('rollback');
        await db
            .transaction(async (logged) => {
                const tx = logged as unknown as DrizzleClient;
                await seedSearch(tx);
                const readsFor = async (filters: { page: number; q?: string }) => {
                    statements.length = 0;
                    await listAll(tx, LAST_SECOND, { actor: ACTOR, pageSize: 2, ...filters });
                    return statements.length;
                };

                expect(await readsFor({ page: 1 })).toBe(1);
                expect(await readsFor({ page: 2 })).toBe(1);
                expect(await readsFor({ page: 1, q: 'nobody' })).toBe(1);
                expect(await readsFor({ page: 3 })).toBe(2);
                throw rollback;
            })
            .catch((error: unknown) => {
                if (error !== rollback) throw error;
            });
    });
});
