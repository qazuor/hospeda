import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { getDb } from '../../client.ts';
import {
    LIVE_SUBSCRIPTION_STATUSES,
    type SelectSubscription,
    subscriptions
} from '../../schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { TERMINAL_SUBSCRIPTION_STATUSES } from '../reconciliation-inventory/reconciliation-inventory.model.ts';

/** An agreement payer and one of its children, as the consistency sweep read them unlocked. */
export interface AgreementPayerChildRow {
    readonly payer: SelectSubscription;
    readonly child: SelectSubscription;
}

type SweepReadInput = { readonly db?: DrizzleClient };

async function readPayersWithChildren(input: {
    readonly db: DrizzleClient;
    readonly payerStatuses: readonly string[];
    readonly childStatuses?: readonly string[];
}): Promise<readonly AgreementPayerChildRow[]> {
    const child = alias(subscriptions, 'agreement_child');
    return input.db
        .select({ payer: subscriptions, child })
        .from(subscriptions)
        .innerJoin(child, eq(child.payerSubscriptionId, subscriptions.id))
        .where(
            and(
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, input.payerStatuses),
                input.childStatuses ? inArray(child.status, input.childStatuses) : undefined
            )
        )
        .orderBy(asc(subscriptions.id), asc(child.id));
}

/** Every live agreement payer with each of its children, whatever the child's state. */
export async function findLiveAgreementPayersWithChildren(
    input: SweepReadInput = {}
): Promise<readonly AgreementPayerChildRow[]> {
    return readPayersWithChildren({
        db: input.db ?? getDb(),
        payerStatuses: LIVE_SUBSCRIPTION_STATUSES
    });
}

/** The live children of a terminal payer: no later transition of that payer will close them. */
export async function findLiveChildrenOfTerminalAgreementPayers(
    input: SweepReadInput = {}
): Promise<readonly AgreementPayerChildRow[]> {
    return readPayersWithChildren({
        db: input.db ?? getDb(),
        payerStatuses: TERMINAL_SUBSCRIPTION_STATUSES,
        childStatuses: LIVE_SUBSCRIPTION_STATUSES
    });
}
