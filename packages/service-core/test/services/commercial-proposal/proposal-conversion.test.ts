/**
 * HOS-3328: the agreement data of an accepted proposal, with fake models and a
 * fixed clock. The refusals keep their order, an accepted proposal converts
 * whatever its validity, the customer is the linked account or nobody, and each
 * problem names its line (AC-6.1, AC-6.2, AC-6.3, AC-6.6).
 */
import {
    type CommercialProposalConversion,
    PermissionEnum,
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';
import {
    ADDON_ID,
    catalog,
    complement,
    PHOTOS,
    RETIRED_ADDON,
    RETIRED_PLAN_VERSION,
    stored,
    storedLine
} from './proposal-draft.fixtures.js';

const STAFF = '00000000-0000-4000-8000-0000000000a1';
const LINKED = '00000000-0000-4000-8000-0000000000a2';
const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';
const ACCEPTED = '00000000-0000-4000-8000-0000000000c1';
const OTHER = '00000000-0000-4000-8000-0000000000c2';
const AGREEMENT = '00000000-0000-4000-8000-0000000000e1';
const RETIRED_PLAN = '00000000-0000-4000-8000-0000000000f1';

/** 23:30 of 16 March in Argentina. */
const NOW = new Date('2026-03-17T02:30:00.000Z');
const ISSUED_AT = new Date('2026-03-10T15:00:00.000Z');
const ACCEPTED_AT = new Date('2026-03-12T15:00:00.000Z');
const TX = { marker: 'outer transaction' } as never;

const actor: Actor = {
    id: STAFF,
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ]
};

const PHOTOS_X2 = {
    addonId: ADDON_ID,
    addonVersionId: PHOTOS,
    slug: 'extra-photos-20',
    name: 'Fotos',
    quantity: 2
};

const acceptedVersion = {
    id: ACCEPTED,
    proposalId: PROPOSAL,
    versionNumber: 1,
    status: 'ISSUED',
    issuedAt: ISSUED_AT,
    validUntil: '2026-03-20',
    recipientName: 'Ana Pérez',
    recipientEmail: 'ana@example.com',
    recipientCompany: 'Cabañas del Río' as string | null,
    content: { ...stored(storedLine()), items: ['Alta asistida'] },
    amountMinor: 2_500_000,
    currency: 'ARS',
    cycle: 'monthly',
    paymentMethod: 'MANUAL',
    conditionsText: 'Condiciones internas'
};

const acceptedProposal = {
    id: PROPOSAL,
    number: 7,
    outcome: 'ACCEPTED' as string | null,
    outcomeVersionId: ACCEPTED as string | null,
    outcomeAt: ACCEPTED_AT as Date | null,
    linkedUserId: null as string | null,
    erasedAt: null as Date | null,
    agreementId: null as string | null
};

afterEach(() => {
    setLogger(serviceLogger);
});

function world({
    proposal = {},
    version = {},
    others = [],
    now = NOW,
    offered = catalog(),
    quoted = []
}: {
    readonly proposal?: Partial<typeof acceptedProposal> | null;
    readonly version?: Partial<typeof acceptedVersion>;
    readonly others?: readonly Record<string, unknown>[];
    readonly now?: Date;
    readonly offered?: ReturnType<typeof catalog>;
    readonly quoted?: readonly Record<string, unknown>[];
} = {}) {
    // Any other call fails: the conversion only reads.
    const proposalModel = {
        findById: vi.fn(async () => (proposal ? { ...acceptedProposal, ...proposal } : null))
    };
    const versionModel = {
        listByProposal: vi.fn(async () => [...others, { ...acceptedVersion, ...version }])
    };
    const readPlanVersions = vi.fn(async () => quoted);
    const service = new CommercialProposalService(
        {},
        {
            catalogReader: { readCatalog: vi.fn(async () => offered), readPlanVersions } as never,
            labelResolver: {} as never,
            settingsReader: {} as never,
            clock: () => now,
            proposalModel: proposalModel as never,
            versionModel: versionModel as never
        }
    );
    const read = async (
        as: Actor = actor
    ): Promise<{
        readonly data?: CommercialProposalConversion;
        readonly error?: { readonly code?: string; readonly reason?: string };
    }> => {
        try {
            return await service.getConversion({ actor: as, id: PROPOSAL });
        } catch (error) {
            return { error: error as { code?: string; reason?: string } };
        }
    };
    return { service, read, proposalModel, versionModel, readPlanVersions };
}

const draft = { ...acceptedVersion, id: OTHER, versionNumber: 2, status: 'DRAFT', issuedAt: null };
const unanswered = { outcome: null, outcomeVersionId: null, outcomeAt: null };
const LONG_AFTER = new Date('2027-08-01T12:00:00.000Z');

describe('getConversion refusals (AC-6.2)', () => {
    it.each([
        ['an unknown proposal', { proposal: null }, 'PROPOSAL_NOT_FOUND'],
        [
            'an erased one, even converted and with a draft',
            { proposal: { erasedAt: NOW, agreementId: AGREEMENT }, others: [draft] },
            'PROPOSAL_ERASED'
        ],
        [
            'a converted one, even with a draft',
            { proposal: { agreementId: AGREEMENT }, others: [draft] },
            'PROPOSAL_ALREADY_CONVERTED'
        ],
        ['an accepted one with an open draft', { others: [draft] }, 'PROPOSAL_DRAFT_EXISTS'],
        [
            'an expired one with an open draft',
            { proposal: unanswered, others: [draft], now: LONG_AFTER },
            'PROPOSAL_DRAFT_EXISTS'
        ],
        [
            'an expired one without an answer',
            { proposal: unanswered, now: LONG_AFTER },
            'PROPOSAL_EXPIRED'
        ],
        ['an issued one without an answer', { proposal: unanswered }, 'PROPOSAL_NOT_ACCEPTED'],
        ['a rejected one', { proposal: { outcome: 'REJECTED' } }, 'PROPOSAL_NOT_ACCEPTED'],
        [
            'a rejected one past its validity',
            { proposal: { outcome: 'REJECTED' }, now: LONG_AFTER },
            'PROPOSAL_NOT_ACCEPTED'
        ]
    ])('refuses %s', async (_name, state, reason) => {
        const { error } = await world(state).read();

        expect(error?.reason).toBe(reason);
    });

    it('refuses an acceptance whose version is missing instead of guessing one', async () => {
        const { error } = await world({ proposal: { outcomeVersionId: OTHER } }).read();

        expect(error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });

    it.each([
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ])('refuses before reading when %s is missing', async (missing) => {
        const { read, proposalModel, versionModel } = world();

        const { error } = await read({
            ...actor,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: actor.permissions.filter((permission) => permission !== missing)
        });

        expect(error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(proposalModel.findById).not.toHaveBeenCalled();
        expect(versionModel.listByProposal).not.toHaveBeenCalled();
    });
});

describe('getConversion data (AC-6.1, AC-6.6)', () => {
    it('hands out the accepted version and nothing else of the row', async () => {
        const line = storedLine({
            limits: [{ key: 'max_photos_per_accommodation', label: 'Fotos', value: 10 }],
            complements: [PHOTOS_X2]
        });
        const { service, proposalModel, versionModel } = world({
            version: { content: { ...stored(line), items: ['Alta asistida'] } },
            offered: catalog({ complements: [complement()] })
        });

        const { data } = await service.getConversion({ actor, id: PROPOSAL }, { tx: TX });

        // The complement stays apart: 10 photos, not 10 plus twice 20.
        expect(data).toEqual({
            id: PROPOSAL,
            number: 7,
            versionNumber: 1,
            customer: {
                linkedUserId: null,
                recipientEmail: 'ana@example.com',
                recipientName: 'Ana Pérez'
            },
            tradeName: 'Cabañas del Río',
            lines: [line],
            items: ['Alta asistida'],
            amountMinor: 2_500_000,
            currency: 'ARS',
            cycle: 'monthly',
            paymentMethod: 'MANUAL',
            acceptedAt: ACCEPTED_AT,
            issuedAt: ISSUED_AT,
            quotedPlans: [],
            priceAgeDays: 6,
            problems: []
        });
        expect(proposalModel.findById).toHaveBeenCalledWith({ id: PROPOSAL, tx: TX });
        expect(versionModel.listByProposal).toHaveBeenCalledWith({ proposalId: PROPOSAL, tx: TX });
    });

    it('reads the versions before the proposal, so an erasure in between is refused', async () => {
        const { read, proposalModel, versionModel } = world();

        await read();

        expect(versionModel.listByProposal.mock.invocationCallOrder[0]).toBeLessThan(
            proposalModel.findById.mock.invocationCallOrder[0] as number
        );
    });

    it('converts one accepted in time long after its validity ended', async () => {
        const { data } = await world({ now: LONG_AFTER }).read();

        expect(data).toMatchObject({
            versionNumber: 1,
            acceptedAt: ACCEPTED_AT,
            priceAgeDays: 509
        });
    });

    it('takes the accepted version, not the first or the newest one', async () => {
        const older = { ...acceptedVersion, id: OTHER, versionNumber: 1, amountMinor: 1 };

        const { data } = await world({ version: { versionNumber: 2 }, others: [older] }).read();

        expect(data).toMatchObject({ versionNumber: 2, amountMinor: 2_500_000 });
    });

    it('counts the age of the price in Argentine days', async () => {
        // Both are 17 March in UTC, and 16 March in Argentina only the first one.
        const issuedAt = new Date('2026-03-17T02:59:00.000Z');
        const age = async (now: string) =>
            (await world({ version: { issuedAt }, now: new Date(now) }).read()).data?.priceAgeDays;

        expect(await age('2026-03-17T02:59:30.000Z')).toBe(0);
        expect(await age('2026-03-17T03:01:00.000Z')).toBe(1);
        // The clock went back: never a negative age.
        expect(await age('2026-03-15T12:00:00.000Z')).toBe(0);
    });

    it('names the linked account when there is one', async () => {
        const { data } = await world({ proposal: { linkedUserId: LINKED } }).read();

        expect(data?.customer).toEqual({
            linkedUserId: LINKED,
            recipientEmail: 'ana@example.com',
            recipientName: 'Ana Pérez'
        });
    });

    it('leaves the trade name empty without a company', async () => {
        const { data } = await world({ version: { recipientCompany: null } }).read();

        expect(data?.tradeName).toBe('');
    });

    it('logs the id and no personal data', async () => {
        const lines: string[] = [];
        const capture = (...args: unknown[]) => lines.push(JSON.stringify(args));
        setLogger({ info: capture, warn: capture, error: capture, debug: capture } as never);

        await world().read();

        const log = lines.join('\n');
        expect(log).toContain(PROPOSAL);
        for (const secret of ['Ana', 'ana@example.com', 'Cabañas', '2500000']) {
            expect(log).not.toContain(secret);
        }
    });
});

describe('getConversion problems (AC-6.3)', () => {
    it('names the line of a retired plan and of a complement no longer offered', async () => {
        const { data } = await world({
            version: {
                content: stored(
                    storedLine({
                        complements: [PHOTOS_X2, { ...PHOTOS_X2, addonVersionId: RETIRED_ADDON }]
                    }),
                    storedLine({ planId: RETIRED_PLAN, planVersionId: RETIRED_PLAN_VERSION })
                )
            },
            offered: catalog({ complements: [complement()] })
        }).read();

        expect(data?.problems).toEqual([
            { code: 'COMPLEMENT_RETIRED', path: 'lines.0.complements.1' },
            { code: 'PLAN_RETIRED', path: 'lines.1' }
        ]);
    });

    it('says nothing of a plan that was only republished', async () => {
        const { data } = await world({
            version: { content: stored(storedLine({ planVersionId: RETIRED_PLAN_VERSION })) }
        }).read();

        expect(data?.problems).toEqual([]);
    });

    it.each([
        [PROVIDER_AMOUNT_FLOOR_MINOR - 1, 'CARD', true],
        [PROVIDER_AMOUNT_FLOOR_MINOR, 'CARD', false],
        [PROVIDER_AMOUNT_CEILING_MINOR, 'CARD', false],
        [PROVIDER_AMOUNT_CEILING_MINOR + 1, 'CARD', true],
        [PROVIDER_AMOUNT_FLOOR_MINOR - 1, 'MANUAL', false],
        [PROVIDER_AMOUNT_CEILING_MINOR + 1, 'MANUAL', false]
    ])('checks the amount %i with %s: problem %s', async (amountMinor, paymentMethod, problem) => {
        const { data } = await world({ version: { amountMinor, paymentMethod } }).read();

        expect(data?.problems).toEqual(
            problem ? [{ code: 'AMOUNT_OUT_OF_BOUNDS', path: 'amountMinor' }] : []
        );
    });
});

describe('the quoted plan version (HOS-3330)', () => {
    it.each([
        true,
        false
    ])('should hand out what the quoted version holds, Tourist VIP %s', async (inheritsTouristVip) => {
        const line = storedLine();
        const { read, readPlanVersions } = world({
            quoted: [
                {
                    planVersionId: line.planVersionId,
                    inheritsTouristVip,
                    entitlements: [{ key: 'publish_accommodations', quota: null }],
                    baseEntitlements: [{ key: 'recover_own_listing', quota: null }],
                    baseLimits: []
                }
            ]
        });

        const { data } = await read();

        expect(readPlanVersions).toHaveBeenCalledExactlyOnceWith({
            planVersionIds: [line.planVersionId]
        });
        expect(data?.quotedPlans).toEqual([
            {
                planVersionId: line.planVersionId,
                inheritsTouristVip,
                entitlements: [{ key: 'recover_own_listing', quota: null }],
                limits: []
            }
        ]);
    });
});
