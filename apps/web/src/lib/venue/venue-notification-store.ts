/**
 * @file venue-notification-store.ts
 * @description Page-level client cache of the visitor's notification state for
 * ONE venue (HOS-2266), shared by every island of the listing: the «Seguir»
 * button in the header and one «Avisame» button per agenda event.
 *
 * ## Why a store and not a call per button
 *
 * The state is one document per venue (`GET .../notification-state`), and a
 * venue page can carry a dozen agenda events. Concurrent first readers share a
 * single in-flight promise and later readers reuse the answer, so the page
 * makes ONE call however many buttons hydrate (model:
 * `user-collections-cache.ts`). The follow button and the «Avisame» follow
 * prompt also write their result back here, so the header chip flips when the
 * prompt is answered.
 *
 * The store lives for the page load (no TTL). A signed-out visitor is stored as
 * `guest` from the shared session cache, without calling the protected endpoint;
 * a `401` (a session that expired meanwhile) is stored as `guest` too.
 */

import type { VenueNotificationState } from '@repo/schemas';
import { resolveSession } from '@/lib/auth-cache';
import {
    classifyVenueNotificationFailure,
    venueNotificationsApi
} from '@/lib/venue/venue-notifications';

/** What the islands know about the visitor and one venue. */
export type VenueNotificationSnapshot =
    | { readonly status: 'loading' }
    /** No session: the buttons are sign-in links. */
    | { readonly status: 'guest' }
    /** The venue plan has no notifications today (a cached page outlived a downgrade): no button. */
    | { readonly status: 'unavailable' }
    /** The venue is missing or not published (404 of the state call): no button at all. */
    | { readonly status: 'missing' }
    /** The state could not be read: the buttons stay usable, the PUT is idempotent. */
    | { readonly status: 'error' }
    | {
          readonly status: 'ready';
          readonly following: boolean;
          readonly subscribedEventIds: readonly string[];
          /** Subscribed events whose reminder will never be sent (HOS-3207, server verdict). */
          readonly unsendableEventIds: readonly string[];
          /** `YYYY-MM-DD` each subscribed event's reminder is for, by event id (HOS-3207). */
          readonly reminderDates: Readonly<Record<string, string>>;
      };

const LOADING: VenueNotificationSnapshot = { status: 'loading' };

const snapshots = new Map<string, VenueNotificationSnapshot>();
const inFlight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function publish({
    venueId,
    next
}: {
    readonly venueId: string;
    readonly next: VenueNotificationSnapshot;
}): void {
    snapshots.set(venueId, next);
    for (const listener of listeners) listener();
}

/** The current snapshot of a venue (`loading` until the first answer). */
export function getVenueNotificationSnapshot({
    venueId
}: {
    readonly venueId: string;
}): VenueNotificationSnapshot {
    return snapshots.get(venueId) ?? LOADING;
}

/** Subscribes to every change of the store; returns the unsubscribe function. */
export function subscribeVenueNotificationStore(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

/**
 * Reads the venue's notification state once per page load. Concurrent callers
 * share one request; a venue already answered is not asked again.
 *
 * @param input.venueId - The venue id.
 */
export async function ensureVenueNotificationState({
    venueId
}: {
    readonly venueId: string;
}): Promise<void> {
    if (snapshots.has(venueId)) return;
    const pending = inFlight.get(venueId);
    if (pending) return pending;

    const load = (async () => {
        try {
            // A visitor known to be signed out needs no call: it would only answer 401.
            // An unanswered session read (`failed`) proves nothing, so the call goes on.
            const session = await resolveSession();
            if (!session.isAuthenticated && !session.failed) {
                publish({ venueId, next: { status: 'guest' } });
                return;
            }
            const result = await venueNotificationsApi.getState({ venueId });
            if (result.ok) {
                const state: VenueNotificationState = result.data;
                publish({
                    venueId,
                    next: {
                        status: 'ready',
                        following: state.following,
                        subscribedEventIds: state.subscribedEventIds,
                        unsendableEventIds: state.unsendableEventIds ?? [],
                        reminderDates: state.reminderDates ?? {}
                    }
                });
                return;
            }
            const failure = classifyVenueNotificationFailure({ error: result.error });
            if (failure === 'sign-in') publish({ venueId, next: { status: 'guest' } });
            else if (failure === 'unavailable')
                publish({ venueId, next: { status: 'unavailable' } });
            else if (failure === 'not-found') publish({ venueId, next: { status: 'missing' } });
            else publish({ venueId, next: { status: 'error' } });
        } catch {
            publish({ venueId, next: { status: 'error' } });
        } finally {
            inFlight.delete(venueId);
        }
    })();
    inFlight.set(venueId, load);
    return load;
}

/** Records the result of a follow / unfollow so every island reflects it. */
export function setVenueFollowing({
    venueId,
    following
}: {
    readonly venueId: string;
    readonly following: boolean;
}): void {
    const current = getVenueNotificationSnapshot({ venueId });
    publish({
        venueId,
        next: {
            status: 'ready',
            following,
            subscribedEventIds: current.status === 'ready' ? current.subscribedEventIds : [],
            unsendableEventIds: current.status === 'ready' ? current.unsendableEventIds : [],
            reminderDates: current.status === 'ready' ? current.reminderDates : {}
        }
    });
}

/** Records the result of an «Avisame» / cancel so every island reflects it. */
export function setVenueEventSubscribed({
    venueId,
    eventId,
    subscribed,
    reminderDate
}: {
    readonly venueId: string;
    readonly eventId: string;
    readonly subscribed: boolean;
    /** Day the reminder is for, as the API answered it. */
    readonly reminderDate?: string | null;
}): void {
    const current = getVenueNotificationSnapshot({ venueId });
    const base = current.status === 'ready' ? current : null;
    const others = (base?.subscribedEventIds ?? []).filter((id) => id !== eventId);
    const { [eventId]: _previous, ...otherDates } = base?.reminderDates ?? {};
    publish({
        venueId,
        next: {
            status: 'ready',
            following: base?.following ?? false,
            reminderDates:
                subscribed && reminderDate
                    ? { ...otherDates, [eventId]: reminderDate }
                    : otherDates,
            subscribedEventIds: subscribed ? [...others, eventId] : others,
            // A fresh PUT/DELETE settles the event: it is no longer "unsendable".
            unsendableEventIds: (base?.unsendableEventIds ?? []).filter((id) => id !== eventId)
        }
    });
}

/** Marks the venue as not notifiable (a 422 under a cached page): the buttons disappear. */
export function markVenueNotificationsUnavailable({ venueId }: { readonly venueId: string }): void {
    publish({ venueId, next: { status: 'unavailable' } });
}

/** Marks the visitor as a guest (a 401 after the state call): the buttons become sign-in links. */
export function markVenueNotificationsGuest({ venueId }: { readonly venueId: string }): void {
    publish({ venueId, next: { status: 'guest' } });
}

/** Test hook: forgets every venue, in-flight call and listener. */
export function resetVenueNotificationStore(): void {
    snapshots.clear();
    inFlight.clear();
    listeners.clear();
}
