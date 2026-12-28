// HOS-3560 (A2.24): the credited charge of an agreement (AC-5.4, AC-5.9, AC-5.10, AC-11.1). The provider
// keeps its lie M15 on: the first charge names no preapproval, only the payer as its reference.
import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import { coveredPeriods, eq, inArray, payments, subscriptions } from '@repo/db';
import { MercadoPagoPaymentProvider } from '@repo/payments';
import { startFakeProviderServer } from '@repo/payments/fake-server';
import { TrialStatusEnum, VerticalEnum } from '@repo/schemas';
import { convertTrialOnTitle } from '@repo/verticals';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { resolveSubscriptionSources } from '../../../src/services/billing/coverage/subscription-sources.js';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createAuthorizationForReference } from '../../../src/services/billing/payment/authorization-for-reference.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { lineVerticals } from './support/agreement-cancel-fixtures.js';
import {
    agreementState,
    linkedAgreement,
    recordingPorts,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';

const servers: { close(): Promise<void> }[] = [];
afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
    await retireAgreements();
});
afterAll(closeServiceTestPool);

const DAY_MS = 86_400_000;
const FAKE_TOKEN = 'fake-server-token';

/** An agreement whose charges reach us over HTTP, through the real adapter. */
async function chargedAgreement(input: Parameters<typeof linkedAgreement>[0] = {}) {
    const f = await linkedAgreement({ lines: threeLines, ...input });
    const server = await startFakeProviderServer({ provider: f.provider, clock: f.clock });
    servers.push(server);
    const records = { missing: false };
    const provider = new MercadoPagoPaymentProvider({
        clock: f.clock,
        baseUrl: server.url,
        accessToken: FAKE_TOKEN,
        authorizationForReference: createAuthorizationForReference({ provider: 'MERCADO_PAGO' }),
        fetch: async (url, init) => {
            const response = await fetch(url, init);
            if (!records.missing || !String(url).includes('/authorized_payments/search'))
                return response;
            // The provider writes the charge record minutes after the payment (HOS-1968).
            const body = (await response.json()) as { readonly paging?: object };
            return Response.json({ ...body, results: [], paging: { ...body.paging, total: 0 } });
        }
    });
    const recording = recordingPorts(f);
    const ports = { ...recording.ports, provider, payments: creditedPaymentsFromLedger };
    return {
        ...recording,
        f,
        ports,
        records,
        charge: async () =>
            (
                await f.provider.charge({
                    authorizationId: f.authorizationId,
                    amount: f.amount,
                    reference: f.payerId
                })
            ).chargeId,
        notice: (chargeId: string) =>
            processProviderNotice(
                {
                    channel: 'WEBHOOKS',
                    delivery: {
                        headers: {},
                        body: JSON.stringify({ type: 'payment', data: { id: chargeId } })
                    }
                },
                ports
            )
    };
}

const paymentsOf = (subscriptionId: string) =>
    getServiceTestDb()
        .select()
        .from(payments)
        .where(eq(payments.subscriptionId, subscriptionId))
        .orderBy(payments.factAt);
const verticalsOf = (events: readonly CoverageChangedEvent[]) =>
    events.map((event) => event.vertical).sort();

describe('AC-5.4 and AC-5.10 the first credited charge', () => {
    it.each([
        ['monthly', '2027-01-26T12:00:00.000Z'],
        ['annual', '2027-12-26T12:00:00.000Z']
    ] as const)('%s: credited to the payer, one event per vertical, one fact', async (cycle, next) => {
        // Arrange
        const a = await chargedAgreement({ cycle, amountMinor: 4_500 });
        const chargeId = await a.charge();

        // Act
        const first = await a.notice(chargeId);
        const again = await a.notice(chargeId);

        // Assert
        expect([first.outcome, again.outcome]).toEqual([
            'PAYMENT_CREDITED',
            'PAYMENT_ALREADY_CREDITED'
        ]);
        const [payment, ...others] = await paymentsOf(a.f.payerId);
        expect(others).toEqual([]);
        expect(payment).toMatchObject({ status: 'SUCCEEDED', providerFactId: chargeId });
        expect(a.coverage).toHaveLength(3);
        expect(verticalsOf(a.coverage)).toEqual(lineVerticals);
        for (const event of a.coverage)
            expect(event).toMatchObject({
                userId: a.f.userId,
                sourceType: 'SUBSCRIPTION',
                change: 'CHANGED'
            });
        expect(a.facts).toEqual([
            {
                kind: 'CHARGE_CREDITED',
                userId: a.f.userId,
                subscriptionId: a.f.payerId,
                subscriptionClass: 'ACUERDO',
                agreementVerticals: expect.arrayContaining(lineVerticals),
                lineCount: 3,
                actorKind: 'SYSTEM',
                occurredAt: payment?.factAt,
                paymentId: payment?.id,
                amountMinor: 4_500,
                currency: 'ARS',
                isFirstCharge: true,
                cycle,
                promoApplied: false
            }
        ]);
        for (const key of ['vertical', 'planVersionId'])
            expect(Object.keys(a.facts[0] ?? {})).not.toContain(key);
        // Only the payer is charged: the covered period and the next date are its own.
        const periods = await getServiceTestDb()
            .select()
            .from(coveredPeriods)
            .where(inArray(coveredPeriods.subscriptionId, [a.f.payerId, ...a.f.childIds]));
        expect(periods.map((period) => period.subscriptionId)).toEqual([a.f.payerId]);
        const state = await agreementState(a.f);
        expect(state.payer.nextChargeAt).toEqual(new Date(next));
        expect(state.children.map((child) => child.nextChargeAt)).toEqual([null, null, null]);
        expect(state.marks).toEqual([]);
    });

    it('is deferred while the charge record is missing, and credited when it appears', async () => {
        // Arrange
        const a = await chargedAgreement();
        const chargeId = await a.charge();
        a.records.missing = true;

        // Act and assert
        expect(await a.notice(chargeId)).toMatchObject({ ack: 'ERROR', outcome: 'DEFERRED' });
        expect(await paymentsOf(a.f.payerId)).toEqual([]);
        expect(a.coverage).toEqual([]);
        a.records.missing = false;
        expect(await a.notice(chargeId)).toMatchObject({ outcome: 'PAYMENT_CREDITED' });
        expect(a.coverage).toHaveLength(3);
    });

    it('converts the running trial of every vertical, reading the committed payment', async () => {
        // Arrange: the listener re-reads the coverage on its own connection, as in production.
        const a = await chargedAgreement();
        const trials = new Map<string, TrialStatusEnum>([
            ['accommodation', TrialStatusEnum.TRIAL_ACTIVE],
            ['venue', TrialStatusEnum.TRIAL_EXPIRED]
        ]);
        const coverage = async ({
            userId,
            vertical
        }: Pick<CoverageChangedEvent, 'userId' | 'vertical'>) => {
            const { sources } = await resolveSubscriptionSources({
                userId,
                vertical,
                ports: { clock: a.f.clock, payments: creditedPaymentsFromLedger }
            });
            return { covered: sources.length > 0, sources };
        };
        type Conversion = Parameters<typeof convertTrialOnTitle>[0];
        const results: Awaited<ReturnType<typeof convertTrialOnTitle>>[] = [];
        const convert = async (event: CoverageChangedEvent) => {
            const row = {
                findTrialForUpdate: async () => {
                    const status = trials.get(event.vertical);
                    return status ? { id: event.vertical, status } : null;
                },
                markConverted: async () => {
                    trials.set(event.vertical, TrialStatusEnum.TRIAL_CONVERTED);
                },
                cancelCampaign: async () => undefined
            };
            results.push(
                await convertTrialOnTitle({
                    unitOfWork: {
                        runLocked: (_key: unknown, work: (tx: typeof row) => unknown) => work(row)
                    } as unknown as Conversion['unitOfWork'],
                    billing: { coverage },
                    afterCommit: {
                        emitCoverageChanged: async () => undefined,
                        invalidateUser: async () => undefined
                    },
                    event
                })
            );
        };
        // The activation alone converts nothing: nobody paid yet.
        for (const vertical of [VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE])
            await convert({
                userId: a.f.userId,
                vertical,
                sourceType: 'SUBSCRIPTION',
                change: 'CHANGED'
            });
        expect(results.map((result) => result.converted)).toEqual([false, false]);
        a.ports.coverageNotices.emitCoverageChanged = convert;

        // Act
        await a.notice(await a.charge());

        // Assert
        expect([...trials.values()]).toEqual([
            TrialStatusEnum.TRIAL_CONVERTED,
            TrialStatusEnum.TRIAL_CONVERTED
        ]);
    });

    it('a payer still pending when its charge arrives publishes its verticals too', async () => {
        const a = await chargedAgreement({ state: 'PENDING', approved: true });
        await a.notice(await a.charge());
        expect(verticalsOf(a.coverage)).toEqual(lineVerticals);
        expect(a.facts).toMatchObject([{ kind: 'CHARGE_CREDITED', isFirstCharge: true }]);
    });

    it('a notice that fails for one vertical does not silence the others nor the credit', async () => {
        const a = await chargedAgreement();
        const seen: string[] = [];
        a.ports.coverageNotices.emitCoverageChanged = async (event) => {
            seen.push(event.vertical);
            if (seen.length === 1) throw new Error('listener down');
        };
        expect(await a.notice(await a.charge())).toMatchObject({ outcome: 'PAYMENT_CREDITED' });
        expect(seen.sort()).toEqual(lineVerticals);
    });
});

describe('AC-5.9 later and late charges', () => {
    it('the second charge moves the next date and changes no coverage', async () => {
        // Arrange
        const a = await chargedAgreement();
        await a.notice(await a.charge());
        a.f.clock.advance({ ms: 31 * DAY_MS });
        a.coverage.length = 0;
        a.facts.length = 0;

        // Act
        await a.notice(await a.charge());

        // Assert
        expect(await paymentsOf(a.f.payerId)).toHaveLength(2);
        expect(a.coverage).toEqual([]);
        expect(a.facts).toMatchObject([
            { kind: 'CHARGE_CREDITED', isFirstCharge: false, cycle: 'monthly' }
        ]);
        expect((await agreementState(a.f)).payer.nextChargeAt).toEqual(
            new Date('2027-02-26T12:00:00.000Z')
        );
    });

    it('a charge of a closed payer is kept and reported, and covers nothing', async () => {
        const a = await chargedAgreement();
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.userId, a.f.userId));
        await a.notice(await a.charge());
        expect(await paymentsOf(a.f.payerId)).toMatchObject([{ status: 'SUCCEEDED' }]);
        expect(a.coverage).toEqual([]);
        expect(a.facts).toMatchObject([{ kind: 'CHARGE_CREDITED', subscriptionId: a.f.payerId }]);
        expect((await agreementState(a.f)).payer.nextChargeAt).toBeNull();
    });
});
