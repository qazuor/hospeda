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
    } = {}
) {
    const { start, approved, ...seed } = input;
    const db = getServiceTestDb();
    const clock = agreementClock(start);
    const agreement = await db.transaction((tx) => seedAgreement({ tx, ...seed }));
    seededUsers.push(agreement.userId);
    const provider = new FakePaymentProvider({
        clock,
        idNamespace: crypto.randomUUID(),
        honestAbout: [
            { lie: 'M1', why: 'the fixture needs the authorization creation to land' },
            { lie: 'M8', why: 'the credited charge must be approved immediately' }
        ],
        withoutBehaviour: [{ behaviour: 'RP12', why: 'the card validation charge is not ours' }]
    });
    const amount = { amountMinor: seed.amountMinor ?? 1500, currency: 'ARS' as const };
    const { authorizationId } = await provider.authorize({
        reference: agreement.payerId,
        reason: 'Agreement',
        amount,
        cadence: { everyMonths: seed.cycle === 'annual' ? 12 : 1 },
        returnUrl: 'https://example.test/return'
    });
    if (approved ?? (seed.state !== undefined && seed.state !== 'PENDING'))
        await provider.approve({ authorizationId });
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
