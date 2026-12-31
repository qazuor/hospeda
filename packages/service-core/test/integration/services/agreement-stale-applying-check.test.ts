/** HOS-3384 (A4.10, AC-8.9, AC-8.18): the check over price decreases stuck `APPLYING`. */
import * as db from '@repo/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { runAgreementConsistencyCheck } from '../../../src/services/billing/agreement/agreement-consistency-check.js';
import { checkStaleApplyingVersions } from '../../../src/services/billing/agreement/check-stale-applying-versions.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    addApplyingVersion,
    marksOf,
    versionEvents
} from './support/agreement-applying-fixtures.js';
import { staffActor } from './support/agreement-cancel-fixtures.js';
import { seedSystemUser } from './support/agreement-end-fixtures.js';
import { linkedAgreement, retireAgreements } from './support/agreement-lifecycle-fixtures.js';
import { versionsOf } from './support/agreement-publish-fixtures.js';
import {
    duringNextRead,
    endAgreementRow,
    NEW,
    OLD,
    payerRow,
    priceMails,
    relinkPayer,
    type StuckDecrease,
    stuckDecrease,
    THIRD,
    versionStatuses
} from './support/agreement-stuck-decrease-fixtures.js';

const { loggerError, loggerWarn } = vi.hoisted(() => ({
    loggerError: vi.fn(),
    loggerWarn: vi.fn()
}));
vi.mock('@repo/logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/logger')>()),
    createLogger: () => ({
        log: vi.fn(),
        info: vi.fn(),
        warn: loggerWarn,
        error: loggerError,
        debug: vi.fn()
    })
}));

beforeAll(async () => seedSystemUser(getServiceTestDb()));
afterEach(async () => {
    vi.restoreAllMocks();
    loggerError.mockClear();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const HOUR_MS = 3_600_000;

/** A decrease published and left unknown, `age` before the run. */
async function stale(input: { readonly providerHolds?: number; readonly age?: number } = {}) {
    const x = await stuckDecrease({ providerHolds: input.providerHolds });
    x.f.clock.advance({ ms: input.age ?? 25 * HOUR_MS });
    return x;
}

/** An `APPLYING` version with no mark yet, as a process that died before its second write. */
async function unmarked(input: { readonly linked?: boolean } = {}) {
    const f = await linkedAgreement({ amountMinor: OLD });
    const versionId = await addApplyingVersion({
        ...f,
        amountMinor: NEW,
        createdAt: f.clock.now(),
        mark: false
    });
    if (input.linked === false)
        await getServiceTestDb()
            .delete(db.providerLinks)
            .where(db.eq(db.providerLinks.subscriptionId, f.payerId));
    f.clock.advance({ ms: 25 * HOUR_MS });
    const ports = { provider: f.provider, clock: f.clock };
    return { f, versionId, ports, read: vi.spyOn(f.provider, 'readAuthorization') };
}

const run = (
    x: Pick<StuckDecrease, 'f' | 'ports'>,
    input: { readonly dryRun?: boolean; readonly signal?: AbortSignal } = {}
) =>
    checkStaleApplyingVersions({
        db: getServiceTestDb(),
        now: x.f.clock.now(),
        dryRun: input.dryRun ?? false,
        signal: input.signal,
        ports: x.ports
    });

const stuckMarks = (payerId: string) => marksOf(payerId, 'VERSION_DE_ACUERDO_SIN_APLICAR');
const statusesOfVersions = async (agreementId: string) =>
    (await versionsOf(agreementId)).map((version) => version.status);
const alerts = (payerId: string) =>
    loggerError.mock.calls.filter(([meta]) => meta?.payerSubscriptionId === payerId);

describe('AC-8.9 the provider already charges the new amount', () => {
    it('promotes, mails once and lifts MOT:27 as the system', async () => {
        const x = await stale({ providerHolds: NEW });

        const result = await run(x);

        expect(result.subscriptionIds).toContain(x.f.payerId);
        expect(await versionStatuses(x)).toEqual(['SUPERSEDED', 'ACTIVE']);
        expect((await payerRow(x))?.agreementVersionId).toBe(x.versionId);
        expect(await priceMails(x)).toHaveLength(1);
        expect(await stuckMarks(x.f.payerId)).toMatchObject([{ liftedBy: db.SYSTEM_USER_ID }]);
        expect(alerts(x.f.payerId)).toEqual([]);
        expect((await run(x)).subscriptionIds).not.toContain(x.f.payerId);
        expect(await priceMails(x)).toHaveLength(1);
    });
});

describe('AC-8.9 anything else only marks', () => {
    async function expectMarked(x: Awaited<ReturnType<typeof unmarked>>) {
        expect(await statusesOfVersions(x.f.agreementId)).toEqual(['ACTIVE', 'APPLYING']);
        expect(await stuckMarks(x.f.payerId)).toMatchObject([{ liftedAt: null }]);
        expect(await versionEvents(x.versionId)).toEqual([]);
        expect(alerts(x.f.payerId).at(-1)?.[2]).toEqual({ capture: true });
    }

    it.each([
        ['the old amount', OLD],
        ['a third amount', THIRD]
    ])('on %s, and a second run accumulates on the same mark', async (_name, held) => {
        const x = await unmarked();
        if (held !== OLD)
            await x.f.provider.changeAmount({
                authorizationId: x.f.authorizationId,
                amount: { amountMinor: held, currency: 'ARS' }
            });
        const change = vi.spyOn(x.f.provider, 'changeAmount');

        expect((await run(x)).subscriptionIds).toContain(x.f.payerId);
        await run(x);

        await expectMarked(x);
        expect(change).not.toHaveBeenCalled();
    });

    it('when the read fails', async () => {
        const x = await unmarked();
        x.read.mockRejectedValue(new Error('ETIMEDOUT buyer@example.test'));

        await run(x);

        await expectMarked(x);
        expect(JSON.stringify(loggerWarn.mock.calls)).not.toContain('buyer@example.test');
    });

    it('when the payer has no preapproval', async () => {
        const x = await unmarked({ linked: false });

        await run(x);

        await expectMarked(x);
        expect(x.read).not.toHaveBeenCalled();
    });
});

describe('the selection', () => {
    it('ignores a version exactly as old as the threshold', async () => {
        const x = await stale({ providerHolds: NEW, age: 24 * HOUR_MS });

        expect((await run(x)).subscriptionIds).not.toContain(x.f.payerId);
        expect(x.read).not.toHaveBeenCalled();
        x.f.clock.advance({ ms: 1 });
        expect((await run(x)).subscriptionIds).toContain(x.f.payerId);
    });

    it('takes the threshold from the agreement settings', async () => {
        const x = await stale({ providerHolds: NEW });
        const actor = await staffActor();
        await getServiceTestDb()
            .insert(db.platformSettings)
            .values({
                key: 'billing.agreementDefaults',
                value: {
                    defaultGraceDays: 10,
                    maxChargeMinor: 100_000_000,
                    linkExpiryDays: 14,
                    applyingStaleHours: 48
                },
                updatedBy: actor.id
            });
        try {
            expect((await run(x)).subscriptionIds).not.toContain(x.f.payerId);
            expect(x.read).not.toHaveBeenCalled();
        } finally {
            await getServiceTestDb()
                .delete(db.platformSettings)
                .where(db.eq(db.platformSettings.key, 'billing.agreementDefaults'));
        }
    });

    it('neither writes nor reads the provider on a dry run', async () => {
        const x = await stale({ providerHolds: NEW });

        expect((await run(x, { dryRun: true })).subscriptionIds).toContain(x.f.payerId);

        expect(x.read).not.toHaveBeenCalled();
        expect(await versionStatuses(x)).toEqual(['ACTIVE', 'APPLYING']);
        expect(await stuckMarks(x.f.payerId)).toMatchObject([{ liftedAt: null }]);
    });

    it('stops before the next version once the budget aborts', async () => {
        const x = await stale({ providerHolds: NEW });

        const result = await run(x, { signal: AbortSignal.abort() });

        expect(result).toEqual({ subscriptionIds: [], failedPayerIds: [] });
        expect(x.read).not.toHaveBeenCalled();
    });
});

describe('AC-8.18 the version moved between the read and the write', () => {
    it.each([
        ['the agreement ended', endAgreementRow],
        ['the preapproval changed', relinkPayer],
        [
            'an abandon failed the version',
            async (x: StuckDecrease) => {
                await getServiceTestDb().transaction(async (tx) => {
                    await db.agreementModel.transitionVersion({
                        tx,
                        versionId: x.versionId,
                        from: 'APPLYING',
                        to: 'FAILED',
                        now: x.f.clock.now()
                    });
                });
            }
        ]
    ])('writes nothing when %s', async (_name, change) => {
        const x = await stale({ providerHolds: NEW });
        duringNextRead(x, () => change(x));

        const result = await run(x);

        expect(result.subscriptionIds).not.toContain(x.f.payerId);
        // Skipped, not failed: the mismatch is an answer, not an error.
        expect(result.failedPayerIds).not.toContain(x.f.payerId);
        expect((await payerRow(x))?.agreementVersionId).toBe(x.f.versionId);
        expect(await priceMails(x)).toEqual([]);
        expect(await stuckMarks(x.f.payerId)).toMatchObject([{ liftedAt: null }]);
        expect(await marksOf(x.f.payerId, 'DIVERGENCIA_DE_MONTO')).toEqual([]);
    });
});

describe('one version failing', () => {
    it('leaves the next one settled', async () => {
        const first = await stale({ providerHolds: NEW });
        const second = await stale({ providerHolds: NEW });
        second.f.clock.set({ at: first.f.clock.now() });
        const real = db.agreementModel.lockVersions.bind(db.agreementModel);
        vi.spyOn(db.agreementModel, 'lockVersions').mockImplementation(async (input) => {
            if (input.agreementId === first.f.agreementId)
                throw new Error('lock failed buyer@example.test');
            return real(input);
        });
        // Each agreement has its own fake: one provider answers for both.
        const provider = {
            readAuthorization: (input: { authorizationId: string }) =>
                (input.authorizationId === first.f.authorizationId
                    ? first
                    : second
                ).f.provider.readAuthorization(input)
        } as StuckDecrease['ports']['provider'];

        const result = await checkStaleApplyingVersions({
            db: getServiceTestDb(),
            now: first.f.clock.now(),
            dryRun: false,
            ports: { provider, clock: first.f.clock }
        });

        expect(result.failedPayerIds).toContain(first.f.payerId);
        expect(result.subscriptionIds).toContain(second.f.payerId);
        expect(await versionStatuses(second)).toEqual(['SUPERSEDED', 'ACTIVE']);
        expect(alerts(first.f.payerId)).toHaveLength(1);
        const [meta] = alerts(first.f.payerId)[0] ?? [];
        expect(meta.error.message).not.toContain('buyer@example.test');
    });
});

describe('check (c) inside the run', () => {
    it('promotes through the job ports and fails loudly without them', async () => {
        const x = await stale({ providerHolds: NEW });
        const input = { now: x.f.clock.now(), dryRun: false, db: getServiceTestDb() };

        await expect(
            runAgreementConsistencyCheck(input, { listingsInVertical: async () => [] })
        ).rejects.toMatchObject({ reason: 'AGREEMENT_CONSISTENCY_PROVIDER_PORT_MISSING' });
        const aborted = await runAgreementConsistencyCheck(
            { ...input, signal: AbortSignal.abort() },
            { listingsInVertical: async () => [], providerReads: x.ports }
        );
        expect(aborted.staleApplyingVersions.subscriptionIds).toEqual([]);
        const result = await runAgreementConsistencyCheck(input, {
            listingsInVertical: async () => [],
            providerReads: x.ports
        });

        expect(result.staleApplyingVersions.subscriptionIds).toContain(x.f.payerId);
        expect(await versionStatuses(x)).toEqual(['SUPERSEDED', 'ACTIVE']);
    });
});
