import { entityRefModel } from '@repo/db';
import {
    type EntityRef,
    type EntityRefContextPart,
    type EntityRefName,
    type EntityRefType,
    PublicationStatusEnum,
    ReceiptSnapshotAmountsSchema
} from '@repo/schemas';
import {
    buildSubscriptionEntityRef,
    describeEntityRefPerson,
    describeEntityRefPlan,
    type EntityRefPersonFacts,
    type EntityRefPlanFacts,
    entityRefContextOf
} from './subscription-entity-ref.js';

/** Reads the references of some ids of one type; an id without a row has no entry. */
type Finder = (
    input: Parameters<typeof entityRefModel.findUsers>[0]
) => Promise<readonly EntityRef[]>;

/** A row that keeps its name after being soft-deleted. */
function namedRef(input: {
    readonly type: EntityRefType;
    readonly row: { readonly id: string; readonly name: string; readonly deletedAt: Date | null };
    readonly context: EntityRefContextPart[];
}): EntityRef {
    const { row, type, context } = input;
    return {
        type,
        id: row.id,
        name: row.name.trim() || null,
        context,
        status: row.deletedAt ? 'deleted' : 'ok'
    };
}

/** A PURGED listing keeps its row and loses its content for good, so it no longer exists. */
function isPurged(row: { readonly publicationStatus: string }): boolean {
    return row.publicationStatus === PublicationStatusEnum.PURGED;
}

function iso(date: Date | string | null | undefined): string | undefined {
    if (!date) return undefined;
    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

function personPart(facts: EntityRefPersonFacts | null) {
    const person = describeEntityRefPerson(facts);
    return person ? { kind: 'person' as const, name: person.name, deleted: person.deleted } : null;
}

/**
 * Who paid and what for: the shared start of the context of payments and refunds. The email is
 * there because two customers can share a name, and staff move money from these references.
 */
async function payerParts(
    row: EntityRefPlanFacts & { readonly person: EntityRefPersonFacts | null }
) {
    return [
        personPart(row.person),
        { kind: 'text' as const, value: describeEntityRefPerson(row.person)?.email },
        { kind: 'text' as const, value: await describeEntityRefPlan(row) }
    ];
}

const listings =
    (type: 'accommodation' | 'experience'): Finder =>
    async (input) =>
        (await entityRefModel.findListings({ ...input, type }))
            .filter((row) => !isPurged(row))
            .map((row) =>
                namedRef({
                    type,
                    row,
                    context: entityRefContextOf([
                        { kind: 'text', value: row.destinationName },
                        personPart(row.owner)
                    ])
                })
            );

/**
 * How each type is read and described. Exhaustive: a new `EntityRefType` does not compile until
 * it has its query here.
 */
export const ENTITY_REF_FINDERS: Readonly<Record<EntityRefType, Finder>> = {
    accommodation: listings('accommodation'),
    experience: listings('experience'),
    venue: async (input) =>
        (await entityRefModel.findVenues(input))
            .filter((row) => !isPurged(row))
            .map((row) =>
                namedRef({
                    type: 'venue',
                    row,
                    context: entityRefContextOf([
                        { kind: 'venueType', value: row.venueType },
                        { kind: 'text', value: row.destinationName }
                    ])
                })
            ),
    destination: async (input) =>
        (await entityRefModel.findDestinations(input)).map((row) =>
            namedRef({
                type: 'destination',
                row,
                context: entityRefContextOf([{ kind: 'text', value: row.location?.state }])
            })
        ),
    event: async (input) =>
        (await entityRefModel.findEvents(input)).map((row) =>
            namedRef({
                type: 'event',
                row,
                context: entityRefContextOf([
                    {
                        kind: row.date?.precision === 'MONTH' ? 'month' : 'date',
                        at: iso(row.date?.start)
                    },
                    { kind: 'text', value: row.placeName?.trim() || row.destinationName }
                ])
            })
        ),
    post: async (input) =>
        (await entityRefModel.findPosts(input)).map((row) =>
            namedRef({
                type: 'post',
                row,
                context: entityRefContextOf([
                    { kind: 'lifecycleState', value: row.lifecycleState },
                    { kind: 'date', at: iso(row.publishedAt ?? row.createdAt) }
                ])
            })
        ),
    user: async (input) =>
        (await entityRefModel.findUsers(input)).map((row) => {
            const person = describeEntityRefPerson(row);
            return {
                type: 'user' as const,
                id: row.id,
                name: person?.name ?? null,
                context: entityRefContextOf([{ kind: 'text', value: person?.email }]),
                status: person?.deleted ? ('deleted' as const) : ('ok' as const)
            };
        }),
    hostTrade: async (input) =>
        (await entityRefModel.findHostTrades(input)).map((row) =>
            namedRef({
                type: 'hostTrade',
                row,
                context: entityRefContextOf([
                    { kind: 'text', value: row.categoryNames },
                    { kind: 'text', value: row.destinationName }
                ])
            })
        ),
    partner: async (input) =>
        (await entityRefModel.findPartners(input)).map((row) =>
            namedRef({
                type: 'partner',
                row,
                context: entityRefContextOf([{ kind: 'text', value: row.typeName }])
            })
        ),
    subscription: async (input) =>
        Promise.all(
            (await entityRefModel.findSubscriptions(input)).map(buildSubscriptionEntityRef)
        ),
    addonInstance: async (input) =>
        (await entityRefModel.findAddonInstances(input)).map((row) => {
            const person = describeEntityRefPerson(row.person);
            return {
                type: 'addonInstance' as const,
                id: row.id,
                name: [person?.name, row.addonName?.trim()].filter(Boolean).join(' · ') || null,
                context: entityRefContextOf([
                    { kind: 'text', value: person?.email },
                    person?.deleted ? { kind: 'person', name: null, deleted: true } : null,
                    { kind: 'date', at: iso(row.acquiredAt) },
                    row.subscriptionId ? null : { kind: 'withoutSubscription' }
                ]),
                status: 'ok' as const,
                ...(row.subscriptionId ? { subscriptionId: row.subscriptionId } : {})
            };
        }),
    payment: async (input) =>
        Promise.all(
            (await entityRefModel.findPayments(input)).map(async (row) => ({
                type: 'payment' as const,
                id: row.id,
                name: {
                    kind: 'payment' as const,
                    amountMinor: row.amountMinor,
                    currency: row.currency,
                    paidAt: row.paidAt.toISOString()
                },
                context: entityRefContextOf([
                    ...(await payerParts(row)),
                    { kind: 'paymentMethod', value: 'CARD' },
                    { kind: 'providerPaymentId', value: row.providerPaymentId }
                ]),
                status: 'ok' as const,
                ...(row.subscriptionId ? { subscriptionId: row.subscriptionId } : {})
            }))
        ),
    manualPayment: async (input) =>
        Promise.all(
            (await entityRefModel.findManualPayments(input)).map(async (row) => {
                const receipt = ReceiptSnapshotAmountsSchema.safeParse(row.receiptAmounts);
                const name: EntityRefName = {
                    kind: 'payment',
                    amountMinor: receipt.success ? receipt.data.totalMinor : null,
                    currency: receipt.success ? receipt.data.currency : null,
                    paidAt: (row.registeredAt ?? row.periodStart).toISOString()
                };
                return {
                    type: 'manualPayment' as const,
                    id: row.id,
                    name,
                    context: entityRefContextOf([
                        ...(await payerParts(row)),
                        { kind: 'paymentMethod', value: 'MANUAL' }
                    ]),
                    status: 'ok' as const,
                    subscriptionId: row.subscriptionId
                };
            })
        ),
    refund: async (input) =>
        Promise.all(
            (await entityRefModel.findRefunds(input)).map(async (row) => ({
                type: 'refund' as const,
                id: row.id,
                name: {
                    kind: 'refund' as const,
                    amountMinor: row.amountMinor,
                    currency: row.currency
                },
                context: entityRefContextOf([
                    ...(await payerParts(row)),
                    {
                        kind: 'paymentDate',
                        at: iso(row.paidAt ?? row.manualRegisteredAt ?? row.manualPeriodStart)
                    },
                    { kind: 'refundStatus', value: row.refundStatus }
                ]),
                status: 'ok' as const
            }))
        ),
    plan: async (input) =>
        Promise.all(
            (await entityRefModel.findPlans(input)).map(async (row) => ({
                type: 'plan' as const,
                id: row.id,
                name: await describeEntityRefPlan(row),
                context: entityRefContextOf([{ kind: 'vertical', value: row.vertical }]),
                status: 'ok' as const
            }))
        )
};
