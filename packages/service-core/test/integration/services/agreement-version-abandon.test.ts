/** HOS-3380 (A4.8, AC-8.12, AC-8.18): staff gives up a stuck price decrease. */
import * as db from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { abandonAgreementVersion } from '../../../src/services/billing/agreement/abandon-agreement-version.service.js';
import { publishAgreementDecrease } from '../../../src/services/billing/agreement/publish-agreement-decrease.service.js';
import { createAmountComparison } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-comparison.js';
import { createRecordedAmountMutationDecisions } from '../../../src/services/billing/reconciliation/sweep/comparisons/amount-mutation-decision.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { marksOf, versionEvents } from './support/agreement-applying-fixtures.js';
import { decisionsOf, staffActor } from './support/agreement-cancel-fixtures.js';
import { seedSystemUser } from './support/agreement-end-fixtures.js';
import { linkedAgreement, retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { markReasons, termsOf } from './support/agreement-publish-fixtures.js';
import {
    duringNextRead,
    endAgreementRow,
    NEW,
    OLD,
    payerInGrace,
    payerRow,
    priceMails,
    queryError,
    relinkPayer,
    type StuckDecrease,
    stuckDecrease,
    THIRD,
    versionStatuses
} from './support/agreement-stuck-decrease-fixtures.js';

beforeAll(async () => seedSystemUser(getServiceTestDb()));
afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const abandon = (x: StuckDecrease, versionId = x.versionId) =>
    abandonAgreementVersion({ actor: x.actor, agreementId: x.f.agreementId, versionId }, x.ports);

const openMark = (x: StuckDecrease) => marksOf(x.f.payerId, 'VERSION_DE_ACUERDO_SIN_APLICAR');
const divergences = (x: StuckDecrease) => marksOf(x.f.payerId, 'DIVERGENCIA_DE_MONTO');
const NOT_APPLYING = { reason: 'AGREEMENT_VERSION_NOT_APPLYING' };

async function expectFailed(x: StuckDecrease) {
    expect(await versionStatuses(x)).toEqual(['ACTIVE', 'FAILED']);
    expect((await payerRow(x))?.agreementVersionId).toBe(x.f.versionId);
    expect(await openMark(x)).toMatchObject([{ liftedBy: x.actor.id }]);
    expect(await versionEvents(x.versionId)).toMatchObject([
        {
            eventType: 'agreement_version.failed',
            actorType: 'admin',
            actorId: x.actor.id,
            reason: 'AV7'
        }
    ]);
    expect(await priceMails(x)).toEqual([]);
    expect(x.change).not.toHaveBeenCalled();
}

async function expectUntouched(x: StuckDecrease) {
    expect(await versionStatuses(x)).toEqual(['ACTIVE', 'APPLYING']);
    expect(await openMark(x)).toMatchObject([{ liftedAt: null }]);
    expect(await versionEvents(x.versionId)).toEqual([]);
    expect(await divergences(x)).toEqual([]);
}

describe('AC-8.12 the three readings of abandon', () => {
    it('promotes on the new amount and answers 409 after committing', async () => {
        const x = await stuckDecrease({ providerHolds: NEW });

        await expect(abandon(x)).rejects.toMatchObject({
            reason: 'AGREEMENT_VERSION_ALREADY_APPLIED'
        });

        expect(await versionStatuses(x)).toEqual(['SUPERSEDED', 'ACTIVE']);
        expect((await payerRow(x))?.agreementVersionId).toBe(x.versionId);
        expect(await priceMails(x)).toHaveLength(1);
        expect(await openMark(x)).toMatchObject([{ liftedBy: x.actor.id }]);
        expect(x.change).not.toHaveBeenCalled();
    });

    it('fails on the old amount, without a divergence', async () => {
        const x = await stuckDecrease();

        await expect(abandon(x)).resolves.toEqual({ versionId: x.versionId, status: 'FAILED' });

        await expectFailed(x);
        expect(await divergences(x)).toEqual([]);
        expect(await decisionsOf({ payerId: x.f.payerId, reason: 'S53' })).toHaveLength(1);
    });

    it('fails on a third amount and marks the divergence', async () => {
        const x = await stuckDecrease({ providerHolds: THIRD });

        await expect(abandon(x)).resolves.toMatchObject({ status: 'FAILED' });

        await expectFailed(x);
        expect(await divergences(x)).toMatchObject([{ liftedAt: null }]);
    });

    it('answers 503 and writes nothing when the read fails', async () => {
        const x = await stuckDecrease();
        x.read.mockRejectedValue(new Error('ETIMEDOUT'));

        await expect(abandon(x)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

        await expectUntouched(x);
    });

    it('works for a payer in grace', async () => {
        const x = await stuckDecrease();
        await payerInGrace(x);

        await expect(abandon(x)).resolves.toMatchObject({ status: 'FAILED' });
    });

    it('refuses a version that is not APPLYING before reading the provider', async () => {
        const x = await stuckDecrease();

        await expect(abandon(x, x.f.versionId)).rejects.toMatchObject(NOT_APPLYING);
        await endAgreementRow(x);
        await expect(abandon(x)).rejects.toMatchObject(NOT_APPLYING);

        expect(x.read).not.toHaveBeenCalled();
    });

    it('is refused on the own agreement and without the permission', async () => {
        const x = await stuckDecrease();

        for (const actor of [
            { ...x.actor, id: x.f.userId },
            { ...x.actor, permissions: [] }
        ])
            await expect(abandon({ ...x, actor })).rejects.toMatchObject({ code: 'FORBIDDEN' });

        expect(x.read).not.toHaveBeenCalled();
    });
});

describe('AC-8.18 abandon re-validates after the read', () => {
    it.each([
        ['the agreement ended', endAgreementRow],
        ['the preapproval changed', relinkPayer]
    ])('writes nothing when %s', async (_name, change) => {
        const x = await stuckDecrease();
        duringNextRead(x, () => change(x));

        await expect(abandon(x)).rejects.toMatchObject(NOT_APPLYING);

        await expectUntouched(x);
    });

    it('writes nothing when another abandon closed the version during its read', async () => {
        const x = await stuckDecrease({ providerHolds: THIRD });
        duringNextRead(x, async () => {
            await abandon(x);
        });

        await expect(abandon(x)).rejects.toMatchObject(NOT_APPLYING);

        expect(await versionEvents(x.versionId)).toHaveLength(1);
        expect(await divergences(x)).toMatchObject([{ liftedAt: null }]);
    });

    it('beats a publish in flight, which then marks the divergence', async () => {
        const f = await linkedAgreement({ amountMinor: OLD });
        f.provider.restoreLie({ lie: 'M1' });
        f.provider.restoreLie({ lie: 'M8' });
        const actor = await staffActor();
        const ports = { provider: f.provider, clock: f.clock };
        const send = f.provider.changeAmount.bind(f.provider);
        vi.spyOn(f.provider, 'changeAmount').mockImplementationOnce(async (input) => {
            const [applying] = (
                await getServiceTestDb()
                    .select()
                    .from(db.agreementVersions)
                    .where(db.eq(db.agreementVersions.agreementId, f.agreementId))
            ).filter((version) => version.status === 'APPLYING');
            await abandonAgreementVersion(
                { actor, agreementId: f.agreementId, versionId: applying?.id ?? '' },
                ports
            );
            return send(input);
        });

        await expect(
            publishAgreementDecrease(
                {
                    actor,
                    agreementId: f.agreementId,
                    terms: await termsOf(f.versionId, { amountMinor: NEW })
                },
                ports
            )
        ).rejects.toMatchObject(NOT_APPLYING);

        expect(await markReasons(f.payerId)).toEqual(['DIVERGENCIA_DE_MONTO']);
    });

    it('carries no query parameter out of a database error', async () => {
        const x = await stuckDecrease();
        vi.spyOn(db.agreementModel, 'transitionVersion').mockRejectedValue(queryError());

        const error = await abandon(x).catch((raw: unknown) => raw);

        expect(error).toMatchObject({ code: 'INTERNAL_ERROR' });
        expect((error as Error).message).not.toContain('secret-item');
        await expectUntouched(x);
    });
});

describe('AC-8.12 the sweep after an abandon', () => {
    it('reports a third amount and never re-sends the abandoned one', async () => {
        const x = await stuckDecrease({ providerHolds: THIRD });
        await abandon(x);
        const database = getServiceTestDb();
        const subscription = await payerRow(x);
        const [providerLink] = await database
            .select()
            .from(db.providerLinks)
            .where(db.eq(db.providerLinks.subscriptionId, x.f.payerId));
        if (!subscription || !providerLink) throw new Error('Payer missing');
        const startedAt = x.f.clock.now();
        const read = await x.f.provider.readAuthorization({
            authorizationId: x.f.authorizationId
        });

        const finding = await createAmountComparison({
            provider: x.f.provider,
            clock: x.f.clock,
            mutations: createRecordedAmountMutationDecisions()
        })({ subscription, providerLink, read, act: { kind: 'decision', startedAt } });

        expect(finding).toMatchObject([{ reason: 'DIVERGENCIA_DE_MONTO' }]);
        expect(x.change).not.toHaveBeenCalled();
    });
});
