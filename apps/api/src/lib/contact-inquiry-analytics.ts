import { AnalyticsEvents } from '@repo/analytics';
import { accommodations, eq, getDb } from '@repo/db';
import { conversationListingRef } from '@repo/schemas';
import type { VisitorContext } from '../utils/visitor-context';
import { captureServerAnalyticsEvent } from './analytics-client';

async function readAccommodationDimensions({ id }: { readonly id: string }) {
    try {
        const [row] = await getDb()
            .select({
                destinationId: accommodations.destinationId,
                ownerId: accommodations.ownerId
            })
            .from(accommodations)
            .where(eq(accommodations.id, id))
            .limit(1);
        return {
            destination_id: row?.destinationId ?? undefined,
            owner_id: row?.ownerId ?? undefined
        };
    } catch {
        // An optional analytics lookup must not break an inquiry.
        return {};
    }
}

/** Starts analytics for a validated request and returns its terminal event emitters. */
export async function startContactInquiryAnalytics({
    body,
    actorId,
    visitor
}: {
    readonly body: Parameters<typeof conversationListingRef>[0] & { readonly locale?: string };
    readonly actorId?: string;
    readonly visitor?: VisitorContext | undefined;
}) {
    const listing = conversationListingRef(body);
    if (!listing) return undefined;

    const dimensions =
        listing.vertical === 'accommodation' ? await readAccommodationDimensions(listing) : {};
    const event = {
        distinctId: actorId ?? `anon:${listing.id}`,
        ...(visitor ? { visitor } : {})
    };
    const properties = {
        listing_id: listing.id,
        vertical: listing.vertical,
        ...dimensions,
        contact_method: 'platform_message',
        is_authenticated: actorId !== undefined,
        locale: body.locale
    };
    captureServerAnalyticsEvent({
        ...event,
        name: AnalyticsEvents.contactOwnerStarted,
        properties
    });

    return {
        complete: () =>
            captureServerAnalyticsEvent({
                ...event,
                name: AnalyticsEvents.contactOwnerCompleted,
                properties: {
                    ...properties,
                    conversation_flow: actorId === undefined ? 'anonymous' : 'authenticated'
                }
            }),
        fail: ({ reason }: { readonly reason: string }) =>
            captureServerAnalyticsEvent({
                ...event,
                name: AnalyticsEvents.contactOwnerFailed,
                properties: { ...properties, failure_reason: reason }
            })
    };
}
