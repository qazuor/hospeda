/** HOS-3381 (A4.7, AC-8.17, AC-8.18): staff applies a stuck price decrease again. */
import * as db from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { applyAgreementVersion } from '../../../src/services/billing/agreement/apply-agreement-version.service.js';
import { failAgreementVersionInTx } from '../../../src/services/billing/agreement/fail-agreement-version.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { marksOf, versionEvents } from './support/agreement-applying-fixtures.js';
import { seedSystemUser } from './support/agreement-end-fixtures.js';
import { retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { markReasons } from './support/agreement-publish-fixtures.js';
import {
    changeFailure,
    duringNextRead,
    endAgreementRow,
    NEW,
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

const apply = (x: StuckDecrease, confirm?: number, versionId = x.versionId) =>
    applyAgreementVersion(
        {
            actor: x.actor,
            agreementId: x.f.agreementId,
            versionId,
            ...(confirm === undefined ? {} : { confirmResendOverAmountMinor: confirm })
        },
        x.ports
    );

const openMark = (x: StuckDecrease) => marksOf(x.f.payerId, 'VERSION_DE_ACUERDO_SIN_APLICAR');
const sent = (x: StuckDecrease) => x.change.mock.calls.map(([call]) => call.amount.amountMinor);
const NOT_APPLYING = { reason: 'AGREEMENT_VERSION_NOT_APPLYING' };

async function expectPromoted(x: StuckDecrease) {
    expect(await versionStatuses(x)).toEqual(['SUPERSEDED', 'ACTIVE']);
    expect((await payerRow(x))?.agreementVersionId).toBe(x.versionId);
    expect(await priceMails(x)).toHaveLength(1);
    expect(await openMark(x)).toMatchObject([{ liftedBy: x.actor.id }]);
}

async function expectStuck(x: StuckDecrease) {
    expect(await versionStatuses(x)).toEqual(['ACTIVE', 'APPLYING']);
    expect((await payerRow(x))?.agreementVersionId).toBe(x.f.versionId);
    expect(await priceMails(x)).toEqual([]);
    expect(await openMark(x)).toMatchObject([{ liftedAt: null }]);
    expect(await versionEvents(x.versionId)).toEqual([]);
}

describe('AC-8.17 apply reads the provider first', () => {
    it('promotes without sending when the provider already charges the new amount', async () => {
        const x = await stuckDecrease({ providerHolds: NEW });

        await expect(apply(x)).resolves.toEqual({ versionId: x.versionId, status: 'ACTIVE' });

        expect(sent(x)).toEqual([]);
        await expectPromoted(x);
    });

    it('re-sends over the old amount and promotes once confirmed', async () => {
        const x = await stuckDecrease();

        await expect(apply(x)).resolves.toEqual({ versionId: x.versionId, status: 'ACTIVE' });

        expect(sent(x)).toEqual([NEW]);
        await expectPromoted(x);
    });

    it('fails the version when the re-send is refused for good', async () => {
        const x = await stuckDecrease();
        x.change.mockRejectedValue(changeFailure('REJECTED'));

        await expect(apply(x)).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
            details: { versionId: x.versionId }
        });

        expect(await versionStatuses(x)).toEqual(['ACTIVE', 'FAILED']);
        expect(await openMark(x)).toMatchObject([{ liftedBy: x.actor.id }]);
        expect(await versionEvents(x.versionId)).toMatchObject([
            { eventType: 'agreement_version.failed', actorType: 'admin', actorId: x.actor.id }
        ]);
        expect(await priceMails(x)).toEqual([]);
    });

    it('answers APPLYING while the re-send is unknown, keeping one mark', async () => {
        const x = await stuckDecrease();
        x.change.mockRejectedValue(changeFailure('UNAVAILABLE'));

        await expect(apply(x)).resolves.toEqual({ versionId: x.versionId, status: 'APPLYING' });

        await expectStuck(x);
    });

    it.each([
        ['without a confirmation', undefined],
        ['with a confirmation that no longer matches', THIRD + 1]
    ])('refuses a third amount %s, sending nothing', async (_name, confirm) => {
        const x = await stuckDecrease({ providerHolds: THIRD });

        await expect(apply(x, confirm)).rejects.toMatchObject({
            reason: 'AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
            details: { providerAmountMinor: THIRD }
        });

        expect(sent(x)).toEqual([]);
        await expectStuck(x);
    });

    it('re-sends over a third amount that staff confirms', async () => {
        const x = await stuckDecrease({ providerHolds: THIRD });

        await expect(apply(x, THIRD)).resolves.toMatchObject({ status: 'ACTIVE' });

        expect(sent(x)).toEqual([NEW]);
        await expectPromoted(x);
    });

    it.each([
        [
            'the read fails',
            (x: StuckDecrease) => void x.read.mockRejectedValue(new Error('ETIMEDOUT'))
        ],
        [
            'the read names another payer',
            (x: StuckDecrease) => {
                const real = x.f.provider.readAuthorization.bind(x.f.provider);
                x.read.mockRestore();
                vi.spyOn(x.f.provider, 'readAuthorization').mockImplementation(async (input) => {
                    const answer = await real(input);
                    return { ...answer, snapshot: { ...answer.snapshot, reference: 'other' } };
                });
            }
        ]
    ])('answers 503 and writes nothing when %s', async (_name, arrange) => {
        const x = await stuckDecrease();
        arrange(x);

        await expect(apply(x)).rejects.toMatchObject({
            code: 'SERVICE_UNAVAILABLE',
            reason: 'AGREEMENT_PROVIDER_READ_FAILED'
        });

        expect(sent(x)).toEqual([]);
        await expectStuck(x);
    });
});

describe('apply refusals before the provider', () => {
    it('refuses a payer that is not ACTIVE without any provider call', async () => {
        const x = await stuckDecrease();
        await payerInGrace(x);

        await expect(apply(x)).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_NOT_ACTIVE' });

        expect(x.read).not.toHaveBeenCalled();
        await expectStuck(x);
    });

    it('answers 409 for a version that is not APPLYING and 404 for one of another agreement', async () => {
        const x = await stuckDecrease();
        const other = await stuckDecrease();

        await expect(apply(x, undefined, x.f.versionId)).rejects.toMatchObject(NOT_APPLYING);
        await expect(apply(x, undefined, other.versionId)).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
        await endAgreementRow(x);
        await expect(apply(x)).rejects.toMatchObject(NOT_APPLYING);
        expect(x.read).not.toHaveBeenCalled();
    });

    it('is refused on the own agreement and without the permission', async () => {
        const x = await stuckDecrease();

        for (const actor of [
            { ...x.actor, id: x.f.userId },
            { ...x.actor, permissions: [] }
        ])
            await expect(apply({ ...x, actor })).rejects.toMatchObject({ code: 'FORBIDDEN' });

        expect(x.read).not.toHaveBeenCalled();
    });
});

describe('AC-8.18 apply re-validates after the provider', () => {
    it('refuses and marks the divergence when an abandon beat its re-send', async () => {
        const x = await stuckDecrease();
        x.change.mockImplementationOnce(async (input) => {
            // What `abandon` commits when its read shows the old amount.
            await getServiceTestDb().transaction(async (tx) => {
                const scopeLock = await lockAgreementScope({ tx, agreementId: x.f.agreementId });
                await failAgreementVersionInTx({
                    tx,
                    scopeLock,
                    payerId: x.f.payerId,
                    versionId: x.versionId,
                    actor: { type: 'admin', id: x.actor.id },
                    now: x.f.clock.now()
                });
            });
            return x.send(input);
        });

        await expect(apply(x)).rejects.toMatchObject(NOT_APPLYING);

        expect(await versionStatuses(x)).toEqual(['ACTIVE', 'FAILED']);
        expect(await markReasons(x.f.payerId)).toContain('DIVERGENCIA_DE_MONTO');
        expect(await priceMails(x)).toEqual([]);
    });

    it.each([
        ['the agreement ended', endAgreementRow],
        ['the preapproval changed', relinkPayer]
    ])('writes nothing when %s during the read', async (_name, change) => {
        const x = await stuckDecrease({ providerHolds: NEW });
        duringNextRead(x, () => change(x));

        await expect(apply(x)).rejects.toMatchObject(NOT_APPLYING);

        await expectStuck(x);
    });

    it('writes nothing when the payer left ACTIVE during a read that sends nothing', async () => {
        const x = await stuckDecrease({ providerHolds: NEW });
        duringNextRead(x, () => payerInGrace(x));

        await expect(apply(x)).rejects.toMatchObject({ reason: 'AGREEMENT_PAYER_NOT_ACTIVE' });

        await expectStuck(x);
    });

    it('records what the provider did when the payer left ACTIVE after the re-send', async () => {
        const x = await stuckDecrease();
        x.change.mockImplementationOnce(async (input) => {
            const answer = await x.send(input);
            await payerInGrace(x);
            return answer;
        });

        await expect(apply(x)).resolves.toMatchObject({ status: 'ACTIVE' });

        await expectPromoted(x);
    });

    it('carries no query parameter out of a database error', async () => {
        const x = await stuckDecrease({ providerHolds: NEW });
        vi.spyOn(db.agreementModel, 'transitionVersion').mockRejectedValue(queryError());

        const error = await apply(x).catch((raw: unknown) => raw);

        expect(error).toMatchObject({ code: 'INTERNAL_ERROR' });
        expect((error as Error).message).not.toContain('secret-item');
        expect((await payerRow(x))?.agreementVersionId).toBe(x.f.versionId);
    });
});
