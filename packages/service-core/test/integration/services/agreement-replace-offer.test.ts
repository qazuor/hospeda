/** HOS-3391 (A4.13: AC-8.3, AC-8.4, AC-8.6, AC-8.10, AC-8.15): staff replaces a pending offer. */
import * as db from '@repo/db';
import type { AgreementVersionTerms, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import { readAgreementPublicationBlock } from '../../../src/services/billing/agreement/agreement-publication-policy.js';
import { previewAgreementVersion } from '../../../src/services/billing/agreement/preview-agreement-offer.service.js';
import { publishAgreementVersion } from '../../../src/services/billing/agreement/publish-agreement-version.service.js';
import { resolveAgreementLink } from '../../../src/services/billing/agreement/resolve-agreement-link.service.js';
import { agreementFixtureNow, driftChild, seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { decisionsOf, staffActor, statusesOf } from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import {
    hoursFromNow,
    linkRow,
    seedCreateKey,
    seedLink
} from './support/agreement-link-fixtures.js';
import { seedPrivatePlanVersion } from './support/agreement-offer-fixtures.js';
import { agreementRow, termsOf, versionsOf } from './support/agreement-publish-fixtures.js';
import { retirePurchases, seedOption } from './support/agreement-purchase-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
    await retirePurchases();
});
afterAll(closeServiceTestPool);

const APPLIED = {
    authorizationId: 'pre-x',
    applied: true,
    checkoutUrl: 'https://mp.example.test/'
};

/** An offer over private current plan versions, with a pending CARD payer unless untouched. */
async function offer(input: { readonly payer?: boolean } = {}) {
    const f = await linkedAgreement({
        state: 'PENDING',
        amountMinor: 900_000,
        lines: [{ vertical: 'venue' }, { vertical: 'partner' }],
        approved: false
    });
    f.provider.restoreLie({ lie: 'M1' });
    f.provider.restoreLie({ lie: 'M8' });
    if (input.payer === false) {
        const tx = getServiceTestDb();
        await tx.delete(db.providerLinks).where(db.eq(db.providerLinks.subscriptionId, f.payerId));
        for (const id of [...f.childIds, f.payerId])
            await tx.delete(db.subscriptions).where(db.eq(db.subscriptions.id, id));
    } else
        await seedCreateKey({ payerId: f.payerId, result: APPLIED, createdAt: hoursFromNow(-1) });
    const actor = await staffActor();
    const { ports } = recordingPorts({
        ...f,
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    const lines: AgreementVersionTerms['lines'] = [];
    // In the order the stored terms read back.
    for (const vertical of ['partner', 'venue'] as const)
        lines.push({
            vertical: vertical as VerticalEnum,
            planVersionId: await seedPrivatePlanVersion(getServiceTestDb(), { vertical })
        });
    const terms = await termsOf(f.versionId, { amountMinor: 1_200_000, lines });
    const request = (changes: Partial<AgreementVersionTerms> = {}) => ({
        actor,
        agreementId: f.agreementId,
        terms: { ...terms, ...changes }
    });
    return {
        f,
        actor,
        ports,
        terms,
        publish: (changes?: Partial<AgreementVersionTerms>) =>
            publishAgreementVersion(request(changes), ports),
        publishNamed: (replacingVersionId: string) =>
            publishAgreementVersion({ ...request(), replacingVersionId }, ports),
        preview: (changes?: Partial<AgreementVersionTerms>) =>
            previewAgreementVersion(request(changes)),
        read: vi.spyOn(f.provider, 'readAuthorization'),
        cancel: vi.spyOn(f.provider, 'cancel')
    };
}
type Offer = Awaited<ReturnType<typeof offer>>;

const statuses = async (o: Offer) => (await versionsOf(o.f.agreementId)).map((v) => v.status);
const link = (o: Offer) => seedLink({ versionId: o.f.versionId, customerUserId: o.f.userId });
const publicationBlock = (o: Offer) =>
    readAgreementPublicationBlock({
        tx: getServiceTestDb(),
        userId: o.f.userId,
        now: agreementFixtureNow
    });

async function expectUntouched(o: Offer, linkId: string) {
    expect(await statuses(o)).toEqual(['OFFERED']);
    expect((await statusesOf(o.f)).slice(0, 3)).toEqual(
        Array.from({ length: 3 }, () => 'PENDING_AUTHORIZATION')
    );
    expect((await linkRow(linkId)).revokedAt).toBeNull();
    expect(o.read).not.toHaveBeenCalled();
    expect(o.cancel).not.toHaveBeenCalled();
}

describe('AC-8.4 replacing a pending offer', () => {
    it.each([
        ['with no payer', false],
        ['with a live payer on the same verticals', true]
    ])('withdraws the old version %s and offers the new one', async (_name, payer) => {
        const o = await offer({ payer });
        const before = await agreementRow(o.f.agreementId);
        const open = await link(o);
        expect(await publicationBlock(o)).toBe('AGREEMENT_RESPONSE_REQUIRED');
        const seen: unknown[] = [];
        o.cancel.mockRestore();
        const original = o.f.provider.cancel.bind(o.f.provider);
        o.cancel = vi.spyOn(o.f.provider, 'cancel').mockImplementation(async (input) => {
            seen.push([await statuses(o), await publicationBlock(o)]);
            return original(input);
        });

        const result = await o.publish();

        expect(result).toEqual({
            httpStatus: 201,
            versionId: expect.any(String),
            changeKind: 'INITIAL',
            applied: true,
            status: 'OFFERED'
        });
        const versions = await versionsOf(o.f.agreementId);
        expect(versions.map((v) => v.status)).toEqual(['WITHDRAWN', 'OFFERED']);
        expect(versions[1]).toMatchObject({
            id: result.versionId,
            versionNumber: 2,
            changeKind: 'INITIAL',
            amountMinor: 1_200_000
        });
        expect(await termsOf(result.versionId)).toEqual(o.terms);
        const after = await agreementRow(o.f.agreementId);
        expect(after).toMatchObject({
            status: 'OFFERED',
            tradeName: before?.tradeName,
            internalNotes: before?.internalNotes
        });
        expect(await publicationBlock(o)).toBe('AGREEMENT_RESPONSE_REQUIRED');
        expect(await linkRow(open.id)).toMatchObject({ revokeReason: 'VERSION_CLOSED' });
        await expect(
            resolveAgreementLink({ token: open.token, now: o.f.clock.now() })
        ).rejects.toMatchObject({ code: 'GONE', details: { cause: 'VERSION_CLOSED' } });
        if (payer) {
            expect((await statusesOf(o.f)).slice(0, 3)).toEqual(
                Array.from({ length: 3 }, () => 'ABANDONED')
            );
            expect(await decisionsOf({ payerId: o.f.payerId, reason: 'S40' })).toHaveLength(1);
            // Committed, with the new offer in place, before the provider heard of it.
            expect(seen).toEqual([[['WITHDRAWN', 'OFFERED'], 'AGREEMENT_RESPONSE_REQUIRED']]);
        } else expect(o.cancel).not.toHaveBeenCalled();
    });
});

describe('AC-8.15 every refusal of the offer, before anything is touched', () => {
    const cases: readonly (readonly [string, Partial<AgreementVersionTerms>, string])[] = [
        ['no lines', { lines: [] }, 'AGREEMENT_NO_LINES'],
        ['an amount under the floor', { amountMinor: 100 }, 'AGREEMENT_AMOUNT_OUT_OF_RANGE'],
        ['grace as long as the cycle', { graceDays: 40 }, 'AGREEMENT_GRACE_NOT_BELOW_CYCLE']
    ];

    it.each(cases)('refuses %s', async (_name, changes, reason) => {
        const o = await offer();
        const open = await link(o);

        await expect(o.publish(changes)).rejects.toMatchObject({ reason });
        await expectUntouched(o, open.id);
    });

    it('refuses a plan version that stopped being current', async () => {
        const o = await offer();
        const open = await link(o);
        const planVersionId = await seedPrivatePlanVersion(getServiceTestDb(), {
            vertical: 'venue',
            current: false
        });

        await expect(
            o.publish({ lines: [{ vertical: 'venue' as VerticalEnum, planVersionId }] })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_LINE_NOT_CURRENT' });
        await expectUntouched(o, open.id);
    });

    it('refuses a tourist plan an inheriting line would sell twice, and preview lists only that', async () => {
        const o = await offer();
        const open = await link(o);
        const planVersionId = await seedPrivatePlanVersion(getServiceTestDb(), {
            vertical: 'experience',
            inheritsTouristVip: true
        });
        const billingOptionId = await seedOption({
            vertical: 'tourist',
            paymentMethods: ['CARD']
        });
        const [option] = await getServiceTestDb()
            .select()
            .from(db.billingOptions)
            .where(db.eq(db.billingOptions.id, billingOptionId));
        await getServiceTestDb()
            .insert(db.subscriptions)
            .values({
                userId: o.f.userId,
                class: 'PRINCIPAL',
                vertical: 'tourist',
                planVersionId: option?.planVersionId ?? '',
                billingOptionId,
                paymentMethod: 'CARD',
                status: 'ACTIVE'
            });
        const experience = 'experience' as VerticalEnum;
        const lines = [...o.terms.lines, { vertical: experience, planVersionId }];

        await expect(o.publish({ lines })).rejects.toMatchObject({
            reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        });
        const preview = await o.preview({ lines });
        expect(preview.problems.map((p) => p.code)).toEqual([
            'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION'
        ]);
        await expectUntouched(o, open.id);
    });

    it('previews a valid replacement without its own offer or children, writing nothing', async () => {
        const o = await offer();
        const open = await link(o);

        await expect(o.preview()).resolves.toEqual({
            valid: true,
            problems: [],
            warnings: [],
            blocking: []
        });
        await expectUntouched(o, open.id);
    });
});

describe('AC-8.6 replacement against activation', () => {
    it('refuses when the customer has already authorized', async () => {
        const o = await offer();
        const open = await link(o);
        await o.f.provider.approve({ authorizationId: o.f.authorizationId });

        await expect(o.publish()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        expect(await statuses(o)).toEqual(['OFFERED']);
        expect((await linkRow(open.id)).revokedAt).toBeNull();
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it('writes nothing when the activation commits after the read', async () => {
        const o = await offer();
        o.read.mockRestore();
        const original = o.f.provider.readAuthorization.bind(o.f.provider);
        vi.spyOn(o.f.provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const read = await original(input);
            await activateAgreementPayer(
                { subscriptionId: o.f.payerId, now: o.f.clock.now() },
                o.ports
            );
            return read;
        });

        await expect(o.publish()).rejects.toMatchObject({
            reason: 'AGREEMENT_PAYER_AUTHORIZING'
        });
        expect(await statuses(o)).toEqual(['ACTIVE']);
        expect((await statusesOf(o.f))[0]).toBe('ACTIVE');
        expect(o.cancel).not.toHaveBeenCalled();
    });
});

describe('replacing a named offer', () => {
    /** Runs `act` once, right after the early read of the offer and before any lock. */
    function afterFirstRead(act: () => Promise<unknown>) {
        const original = db.agreementModel.findVersions.bind(db.agreementModel);
        vi.spyOn(db.agreementModel, 'findVersions').mockImplementationOnce(async (input) => {
            const versions = await original(input);
            await act();
            return versions;
        });
    }

    it('replaces the offer it names', async () => {
        const o = await offer();

        await expect(o.publishNamed(o.f.versionId)).resolves.toMatchObject({ status: 'OFFERED' });
        expect(await statuses(o)).toEqual(['WITHDRAWN', 'OFFERED']);
    });

    it('refuses an offer activated before the lock, rereading under it', async () => {
        const o = await offer();
        afterFirstRead(() =>
            activateAgreementPayer({ subscriptionId: o.f.payerId, now: o.f.clock.now() }, o.ports)
        );

        await expect(o.publishNamed(o.f.versionId)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        expect(await statuses(o)).toEqual(['ACTIVE']);
        expect(o.read).not.toHaveBeenCalled();
        expect(o.cancel).not.toHaveBeenCalled();
    });

    it('refuses when another offer took its place before the lock', async () => {
        const o = await offer({ payer: false });
        afterFirstRead(() => o.publish({ amountMinor: 1_300_000 }));

        await expect(o.publishNamed(o.f.versionId)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_NOT_OFFERED'
        });
        expect(await statuses(o)).toEqual(['WITHDRAWN', 'OFFERED']);
    });
});

describe('the dispatcher', () => {
    async function seeded(input: Parameters<typeof linkedAgreement>[0]) {
        const f = await linkedAgreement({ amountMinor: 900_000, ...input });
        const actor = await staffActor();
        const { ports } = recordingPorts(f);
        const change = vi.spyOn(f.provider, 'changeAmount');
        const publish = async (changes: Partial<AgreementVersionTerms>, by = actor) =>
            publishAgreementVersion(
                {
                    actor: by,
                    agreementId: f.agreementId,
                    terms: await termsOf(f.versionId, changes)
                },
                ports
            );
        return { f, actor, publish, change };
    }

    it.each([
        ['a higher amount', { amountMinor: 900_001 }, 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'],
        ['another cycle', { cycle: 'annual' }, 'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'],
        [
            'another method',
            { paymentMethod: 'MANUAL', graceDays: null },
            'AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT'
        ],
        ['no change but grace', { graceDays: 2 }, 'AGREEMENT_VERSION_NO_CHANGE']
    ] as const)('refuses %s on an ACTIVE agreement', async (_name, changes, reason) => {
        const x = await seeded({});

        await expect(x.publish(changes)).rejects.toMatchObject({ reason });
        expect(await versionsOf(x.f.agreementId)).toHaveLength(1);
        expect(x.change).not.toHaveBeenCalled();
    });

    it('lowers the price of an ACTIVE agreement', async () => {
        const x = await seeded({});

        await expect(x.publish({ amountMinor: 800_000 })).resolves.toMatchObject({
            httpStatus: 201,
            changeKind: 'DECREASE',
            status: 'ACTIVE'
        });
    });

    it('sends a MANUAL decrease to its own transaction', async () => {
        const f = await getServiceTestDb().transaction((tx) =>
            seedAgreement({ tx, paymentMethod: 'MANUAL', amountMinor: 900_000 })
        );

        // No next charge was seeded, so the MANUAL path itself refuses the payer.
        await expect(
            publishAgreementVersion(
                {
                    actor: await staffActor(),
                    agreementId: f.agreementId,
                    terms: await termsOf(f.versionId, { amountMinor: 800_000 })
                },
                recordingPorts({ provider: f.provider, clock: agreementClock() }).ports
            )
        ).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_NOT_ACTIVE' });
        expect(await versionsOf(f.agreementId)).toHaveLength(1);
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'CANCELLED' })
            .where(db.eq(db.subscriptions.userId, f.userId));
    });

    it.each([
        'CANCELLED',
        'ABANDONED'
    ] as const)('refuses a finished agreement (%s)', async (state) => {
        const x = await seeded({ state });

        await expect(x.publish({ amountMinor: 800_000 })).rejects.toMatchObject({
            reason: 'AGREEMENT_NOT_LIVE'
        });
        expect(await versionsOf(x.f.agreementId)).toHaveLength(1);
    });

    it('answers 404 for an unknown agreement and 403 for the own one', async () => {
        const x = await seeded({ state: 'PENDING', approved: false });
        const terms = await termsOf(x.f.versionId);

        // No next charge was seeded, so the MANUAL path itself refuses the payer.
        await expect(
            publishAgreementVersion(
                { actor: x.actor, agreementId: crypto.randomUUID(), terms },
                recordingPorts(x.f).ports
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        const own = { ...x.actor, id: x.f.userId };
        await expect(x.publish({}, own)).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(
            previewAgreementVersion({ actor: own, agreementId: x.f.agreementId, terms })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('has no version preview for an agreement that is not OFFERED', async () => {
        const x = await seeded({});
        const terms = await termsOf(x.f.versionId);

        await expect(
            previewAgreementVersion({ actor: x.actor, agreementId: x.f.agreementId, terms })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_VERSION_NOT_OFFERED' });
    });

    it('replaces an offer whose child drifted, forcing it closed', async () => {
        const o = await offer();
        await driftChild({
            tx: getServiceTestDb(),
            childId: o.f.childIds[0] ?? '',
            status: 'ACTIVE'
        });

        await o.publish();

        expect((await statusesOf(o.f)).slice(0, 3)).not.toContain('PENDING_AUTHORIZATION');
        expect((await statusesOf(o.f)).slice(0, 3)).not.toContain('ACTIVE');
        expect(await statuses(o)).toEqual(['WITHDRAWN', 'OFFERED']);
    });
});
