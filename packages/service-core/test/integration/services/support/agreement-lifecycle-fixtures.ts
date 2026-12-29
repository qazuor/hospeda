import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import {
    agreements,
    agreementVersions,
    asc,
    coverageLosses,
    emailOutbox,
    eq,
    inArray,
    providerLinks,
    reconciliationMarks,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { vi } from 'vitest';
import type { SinkFact } from '../../../../src/services/billing/facts/billing-fact-sink.js';
import { creditedPaymentsFromLedger } from '../../../../src/services/billing/payment/payment-ledger.js';
import { recordChargeFact } from '../../../../src/services/billing/payment/record-charge-fact.service.js';
import type { BeforeCancelNotice } from '../../../../src/services/billing/subscription/start-subscription.service.js';
import { agreementFixtureNow, seedAgreement } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { noTouristVip } from './tourist-vip.js';

const seededUsers: string[] = [];

/** A clock the test moves; it starts at the instant the agreement fixtures were created. */
export function agreementClock(start: Date = agreementFixtureNow) {
    let current = start.getTime();
    return {
        now: () => new Date(current),
        advance: ({ ms }: { readonly ms: number }) => {
            current += ms;
        },
        set: ({ at }: { readonly at: Date }) => {
            current = at.getTime();
        }
    };
}

/** Commits an agreement whose CARD payer is linked to a real preapproval of the fake provider. */
export async function linkedAgreement(
    input: Omit<Parameters<typeof seedAgreement>[0], 'tx'> & {
        readonly start?: Date;
        /** Whether the customer already approved the preapproval; `true` unless pending. */
        readonly approved?: boolean;
        /** Delivers each provider notice once and at once, for the tests that consume one. */
        readonly promptNotices?: boolean;
        /** Rows a published plan version only takes in the transaction that creates it. */
        readonly alsoSeed?: (
            input: Parameters<typeof seedAgreement>[0] & { readonly versionId: string }
        ) => Promise<void>;
    } = {}
) {
    const { start, approved, promptNotices = false, alsoSeed, ...seed } = input;
    const db = getServiceTestDb();
    const clock = agreementClock(start);
    const agreement = await db.transaction(async (tx) => {
        const seeded = await seedAgreement({ tx, ...seed });
        await alsoSeed?.({ tx, versionId: seeded.versionId });
        return seeded;
    });
    seededUsers.push(agreement.userId);
    // Two literals: the guard of the fake only accepts lies named in place.
    const provider = promptNotices
        ? new FakePaymentProvider({
              clock,
              idNamespace: crypto.randomUUID(),
              honestAbout: [
                  { lie: 'M1', why: 'the fixture needs the authorization creation to land' },
                  { lie: 'M8', why: 'the credited charge must be approved immediately' },
                  { lie: 'M6', why: 'the cancellation must produce one delivery' }
              ],
              withoutBehaviour: [
                  { behaviour: 'RP12', why: 'the card validation charge is not ours' }
              ]
          })
        : new FakePaymentProvider({
              clock,
              idNamespace: crypto.randomUUID(),
              honestAbout: [
                  { lie: 'M1', why: 'the fixture needs the authorization creation to land' },
                  { lie: 'M8', why: 'the credited charge must be approved immediately' }
              ],
              withoutBehaviour: [
                  { behaviour: 'RP12', why: 'the card validation charge is not ours' }
              ]
          });
    const amount = { amountMinor: seed.amountMinor ?? 1500, currency: 'ARS' as const };
    const { authorizationId } = await provider.authorize({
        reference: agreement.payerId,
        reason: 'Agreement',
        amount,
        cadence: { everyMonths: seed.cycle === 'annual' ? 12 : 1 },
        returnUrl: 'https://example.test/return'
    });
    if (approved ?? seed.state !== 'PENDING') await provider.approve({ authorizationId });
    await db.insert(providerLinks).values({
        subscriptionId: agreement.payerId,
        provider: 'MERCADO_PAGO',
        providerId: authorizationId
    });
    return { ...agreement, provider, clock, authorizationId, amount };
}

/** Ports that record every fact and coverage event an act publishes after its commit. */
export function recordingPorts(input: {
    readonly provider: FakePaymentProvider;
    readonly clock: ReturnType<typeof agreementClock>;
    readonly beforeCancelNotice?: BeforeCancelNotice;
}) {
    const facts: SinkFact[] = [];
    const coverage: CoverageChangedEvent[] = [];
    return {
        facts,
        coverage,
        ports: {
            provider: input.provider,
            clock: input.clock,
            beforeCancelNotice: input.beforeCancelNotice ?? {
                beforeCancel: vi.fn<BeforeCancelNotice['beforeCancel']>(async () => 'SENT')
            },
            touristVipInheritance: noTouristVip,
            coverageNotices: {
                emitCoverageChanged: async (event: CoverageChangedEvent) => {
                    coverage.push(event);
                }
            },
            billingFacts: { emit: (fact: SinkFact) => void facts.push(fact) }
        }
    };
}

/** Charges the linked preapproval once and records the credited payment. */
export async function creditedCharge(
    agreement: Awaited<ReturnType<typeof linkedAgreement>>,
    ports: ReturnType<typeof recordingPorts>['ports']
) {
    const { chargeId } = await agreement.provider.charge({
        authorizationId: agreement.authorizationId,
        amount: agreement.amount,
        reference: agreement.payerId
    });
    const recorded = await recordChargeFact(
        { chargeId },
        { ...ports, payments: creditedPaymentsFromLedger }
    );
    return { chargeId, recorded };
}

const DAY_MS = 86_400_000;
export const threeLines = [
    { vertical: 'venue' },
    { vertical: 'accommodation' },
    { vertical: 'partner' }
] as const;

/** An agreement with one paid month whose next cycle was just rejected at the provider. */
export async function rejectedCycle(
    input: Parameters<typeof linkedAgreement>[0] & {
        readonly approveOnAttempt?: 2 | 3 | 4;
        readonly paid?: boolean;
        readonly beforeCancelNotice?: BeforeCancelNotice;
    } = {}
) {
    const { approveOnAttempt, paid = true, beforeCancelNotice, ...seed } = input;
    const f = await linkedAgreement({ lines: threeLines, graceDays: 9, ...seed });
    const recording = recordingPorts({ ...f, beforeCancelNotice });
    if (paid) await creditedCharge(f, recording.ports);
    f.clock.advance({ ms: 31 * DAY_MS });
    const { chargeId } = await f.provider.failChargeCycle({
        authorizationId: f.authorizationId,
        declineReason: 'issuer_declined',
        approveOnAttempt
    });
    const read = await f.provider.readCharge({ chargeId });
    const createdAt = Date.parse(read.snapshot.createdAt);
    const expiresAt = Date.parse(read.snapshot.expiresAt ?? read.snapshot.createdAt);
    recording.facts.length = 0;
    recording.coverage.length = 0;
    const ports = { ...recording.ports, payments: creditedPaymentsFromLedger };
    return {
        f,
        ...recording,
        ports,
        chargeId,
        notice: () => recordChargeFact({ chargeId }, ports),
        approveRetry: () => f.clock.set({ at: new Date(createdAt + (expiresAt - createdAt) / 4) })
    };
}

/** Everything one agreement act may write, read back from the committed state. */
export async function agreementState(input: {
    readonly payerId: string;
    readonly versionId: string;
    readonly agreementId: string;
    readonly userId: string;
}) {
    const db = getServiceTestDb();
    const [payer] = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, input.payerId));
    if (!payer) throw new Error('Payer disappeared');
    const children = await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.payerSubscriptionId, input.payerId))
        .orderBy(asc(subscriptions.id));
    const [version] = await db
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.id, input.versionId));
    const [agreement] = await db
        .select()
        .from(agreements)
        .where(eq(agreements.id, input.agreementId));
    const mails = await db
        .select()
        .from(emailOutbox)
        .where(eq(emailOutbox.recipientUserId, input.userId));
    const losses = await db
        .select()
        .from(coverageLosses)
        .where(eq(coverageLosses.userId, input.userId));
    const marks = await db
        .select()
        .from(reconciliationMarks)
        .where(
            inArray(reconciliationMarks.subscriptionId, [
                payer.id,
                ...children.map((child) => child.id)
            ])
        );
    return {
        payer,
        children,
        version: version?.status,
        agreement: agreement?.status,
        mails,
        losses,
        marks
    };
}

/** Closes what the tests of a file committed, so no live row outlives them. */
export async function retireAgreements(): Promise<void> {
    const users = seededUsers.splice(0);
    if (users.length === 0) return;
    await getServiceTestDb()
        .update(subscriptions)
        .set({
            status: 'CANCELLED',
            graceStartedAt: null,
            graceEndsAt: null,
            serviceEndsAt: null
        })
        .where(inArray(subscriptions.userId, users));
}

/** Resolves once `count` other sessions of this database wait for a lock. */
export async function waitForLockWaiters(count = 1): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt++) {
        const { rows } = await getServiceTestDb().execute(
            "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"
        );
        if (Number(rows[0]?.waiting) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('No session is waiting for a lock');
}

/** Holds a transaction open after `work`, until released. */
export function holdTransaction(
    work: (tx: ReturnType<typeof getServiceTestDb>) => Promise<unknown>
): {
    readonly ready: Promise<void>;
    readonly release: () => Promise<void>;
} {
    let open: () => void = () => undefined;
    let ready: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
        open = resolve;
    });
    const started = new Promise<void>((resolve) => {
        ready = resolve;
    });
    const done = getServiceTestDb().transaction(async (tx) => {
        await work(tx as ReturnType<typeof getServiceTestDb>);
        ready();
        await gate;
    });
    return {
        ready: started,
        release: () => {
            open();
            return done;
        }
    };
}
