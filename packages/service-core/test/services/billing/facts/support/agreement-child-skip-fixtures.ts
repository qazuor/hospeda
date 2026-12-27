import type { DrizzleClient } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { expect, vi } from 'vitest';
import type { Actor } from '../../../../../src/types/index.ts';

/** The act instant shared by the child-skip suites. */
export const childSkipNow = new Date('2026-12-26T12:00:00Z');

/**
 * The two rows every emitter is driven with. They differ ONLY in the payment method, so a fact
 * emitted for one and not for the other can only come from the child skip.
 */
export const CHILD_SKIP_CASES = [
    { name: 'an agreement child', paymentMethod: 'AGREEMENT', facts: 0 },
    { name: 'an ordinary principal', paymentMethod: 'MANUAL', facts: 1 }
] as const;

/** A principal-shaped row that reached the emitter as if every earlier gate had missed it. */
export function childSkipRow(input: {
    readonly paymentMethod: string;
    readonly status: string;
    readonly serviceEndsAt?: Date;
}) {
    return {
        id: crypto.randomUUID(),
        userId: crypto.randomUUID(),
        class: 'PRINCIPAL',
        vertical: 'venue',
        planVersionId: crypto.randomUUID(),
        billingOptionId: crypto.randomUUID(),
        succeedsId: null,
        firstChargeAt: null,
        cancellationReason: null,
        createdAt: new Date('2026-12-01T12:00:00Z'),
        serviceEndsAt: input.serviceEndsAt ?? null,
        status: input.status,
        paymentMethod: input.paymentMethod,
        payerSubscriptionId: input.paymentMethod === 'AGREEMENT' ? crypto.randomUUID() : null
    };
}

/**
 * Runs an act the customer addresses to a row by id. An agreement child is refused before
 * anything is written and pointed at its payer (AC-7.2); an ordinary row ends with `outcome`.
 */
export async function expectRefusedOnlyForChild(input: {
    readonly row: ReturnType<typeof childSkipRow>;
    readonly act: Promise<{ readonly outcome: string }>;
    readonly outcome: string;
}): Promise<void> {
    if (input.row.payerSubscriptionId)
        await expect(input.act).rejects.toMatchObject({
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: input.row.payerSubscriptionId }
        });
    else expect((await input.act).outcome).toBe(input.outcome);
}

/** A database whose every read or write on a table resolves to the rows given for it. */
export function fakeFactDb(rows: ReadonlyMap<object, readonly object[]>): DrizzleClient {
    const chain = (initial?: object): object => {
        let table = initial;
        const proxy: object = new Proxy(
            {},
            {
                get: (_target, property) => {
                    if (property === 'then')
                        return (resolve: (value: readonly object[]) => void) =>
                            resolve((table && rows.get(table)) ?? []);
                    return (...args: readonly object[]) => {
                        if (property === 'from') table ??= args[0];
                        return proxy;
                    };
                }
            }
        );
        return proxy;
    };
    const db = {
        select: () => chain(),
        insert: (table: object) => chain(table),
        update: (table: object) => chain(table),
        transaction: async (work: (tx: object) => Promise<object>) => work(db)
    };
    return db as unknown as DrizzleClient;
}

/** The ports every emitter needs, with the sink and the coverage notices as spies. */
export function childSkipPorts() {
    const clock = { now: () => childSkipNow };
    return {
        clock,
        provider: new FakePaymentProvider({ idNamespace: crypto.randomUUID(), clock }),
        beforeCancelNotice: { beforeCancel: vi.fn(async () => 'SENT' as const) },
        coverageNotices: { emitCoverageChanged: vi.fn(async () => undefined) },
        billingFacts: { emit: vi.fn() },
        complements: {} as never,
        orphanhood: {} as never
    };
}

/** The owner of a row, with no administrative permission. */
export function ownerOf(row: { readonly userId: string }): Actor {
    return { id: row.userId, permissions: [] } as unknown as Actor;
}
