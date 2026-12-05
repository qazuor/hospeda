/**
 * Shared kit of the HOS-2780 translator unit tests: a fake read port, a fact
 * builder, and the contract check every translator output must pass (AC-17).
 */
import { INTEGRATION_EVENT_VERSION, IntegrationEventSchema } from '@repo/schemas';
import { expect } from 'vitest';
import type {
    IntegrationEventDraft,
    IntegrationFact,
    IntegrationListingDestination,
    IntegrationReadPort
} from '../../../../src/services/integration';
import { type FakeBillingWorld, fakeBillingReadPort } from './billing-test-kit';

export const CAPTURED_AT = new Date('2026-12-04T15:02:11.000Z');
export const TXID = '884213';

/** The fact id every built fact carries; per-fact natural keys end with it. */
export const FACT_ID = 4711;

/** Options of {@link fakeReadPort}. */
export interface FakeReadOptions {
    readonly closedUserIds?: readonly string[];
    readonly destinations?: Readonly<Record<string, IntegrationListingDestination>>;
    readonly goldOwnerIds?: readonly string[];
    readonly planVersionVerticals?: Readonly<Record<string, string>>;
    /** The billing state the billing reads answer from (PR 3). */
    readonly billing?: FakeBillingWorld;
}

/** A read port backed by plain maps; records every call it receives. */
export function fakeReadPort(options: FakeReadOptions = {}): IntegrationReadPort & {
    readonly calls: string[];
} {
    const calls: string[] = [];
    return {
        ...fakeBillingReadPort(options.billing ?? {}, calls),
        calls,
        isUserClosed: async ({ userId }) => {
            calls.push(`isUserClosed:${userId}`);
            return options.closedUserIds?.includes(userId) ?? false;
        },
        readDestination: async ({ destinationId }) => {
            calls.push(`readDestination:${destinationId}`);
            return options.destinations?.[destinationId] ?? null;
        },
        listingPublicUrl: ({ vertical, slug }) =>
            `https://hospeda.com.ar/es/${vertical === 'partner' ? 'partners' : vertical}/${slug}/`,
        partnerHasPublicPage: async ({ ownerUserId }) => {
            calls.push(`partnerHasPublicPage:${ownerUserId}`);
            return options.goldOwnerIds?.includes(ownerUserId) ?? false;
        },
        readPlanVersionVertical: async ({ planVersionId }) =>
            options.planVersionVerticals?.[planVersionId] ?? null
    };
}

/** Builds a captured fact. */
export function fact(input: {
    readonly tableName: string;
    readonly rowId: string;
    readonly op: 'INSERT' | 'UPDATE';
    readonly old?: Readonly<Record<string, unknown>> | null;
    readonly next: Readonly<Record<string, unknown>>;
}): IntegrationFact {
    return {
        id: FACT_ID,
        txid: TXID,
        tableName: input.tableName,
        op: input.op,
        rowId: input.rowId,
        old: input.old ?? null,
        new: input.next,
        capturedAt: CAPTURED_AT
    };
}

/**
 * Asserts a draft is the envelope it will become: strict `data`, subject rules and
 * envelope shape (AC-17). Returns the draft for chaining.
 */
export function expectContractValid(
    draft: IntegrationEventDraft | undefined
): IntegrationEventDraft {
    expect(draft).toBeDefined();
    const value = draft as IntegrationEventDraft;
    const parsed = IntegrationEventSchema.safeParse({
        id: '00000000-0000-4000-8000-000000000000',
        seq: 1,
        type: value.type,
        version: INTEGRATION_EVENT_VERSION,
        occurredAt: value.occurredAt.toISOString(),
        emittedAt: CAPTURED_AT.toISOString(),
        historical: false,
        naturalKey: value.naturalKey,
        subject: value.subject,
        data: value.data
    });
    expect(parsed.error?.issues ?? []).toEqual([]);
    return value;
}
