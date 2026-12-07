import type { ListingCreatedData, VerticalEnum } from '@repo/schemas';
import type { IntegrationEventDraft, IntegrationFact } from '../integration-translator.types';
import { type FactRow, factRecord, recordString, sameJson } from './fact-values';
import type { IntegrationListingVerticalName } from './integration-read-port';

/** The contract's contact fields of a listing (contract v1, event 2). */
export interface ListingContact {
    readonly email: string | null;
    readonly phone: string | null;
    readonly whatsapp: string | null;
}

/** The phone key each `preferredPhone` value points at. */
const PREFERRED_PHONE_KEY: Readonly<Record<string, string>> = {
    HOME: 'homePhone',
    WORK: 'workPhone',
    MOBILE: 'mobilePhone'
};

/** The email key each `preferredEmail` value points at (there is no mobile email). */
const PREFERRED_EMAIL_KEY: Readonly<Record<string, string>> = {
    HOME: 'personalEmail',
    WORK: 'workEmail'
};

/**
 * Maps a listing's `contact_info` jsonb to the contract's three contact fields.
 *
 * - `email`: the key `preferredEmail` points at when it holds a value, else
 *   `workEmail`, else `personalEmail`.
 * - `phone`: the key `preferredPhone` points at when it holds a value, else
 *   `mobilePhone`, `workPhone`, `homePhone`, in that order.
 * - `whatsapp`: `whatsapp`.
 *
 * When the owner's account is closed, all three are null: they may be the owner's
 * personal mailbox and phones (spec 7.12, AC-22).
 *
 * @param input - `{ row, ownerClosed }`.
 * @returns The contact fields.
 */
export function listingContact(input: {
    readonly row: FactRow;
    readonly ownerClosed: boolean;
}): ListingContact {
    if (input.ownerClosed) return { email: null, phone: null, whatsapp: null };
    const record = factRecord({ row: input.row, column: 'contact_info' });
    const pick = (keys: readonly (string | undefined)[]): string | null => {
        for (const key of keys) {
            if (key === undefined) continue;
            const value = recordString({ record, key });
            if (value !== null) return value;
        }
        return null;
    };
    const preferredEmail =
        PREFERRED_EMAIL_KEY[recordString({ record, key: 'preferredEmail' }) ?? ''];
    const preferredPhone =
        PREFERRED_PHONE_KEY[recordString({ record, key: 'preferredPhone' }) ?? ''];
    return {
        email: pick([preferredEmail, 'workEmail', 'personalEmail']),
        phone: pick([preferredPhone, 'mobilePhone', 'workPhone', 'homePhone']),
        whatsapp: recordString({ record, key: 'whatsapp' })
    };
}

/**
 * What a listing event says about the listing, minus its status: the fields whose
 * change makes a `listing.updated` (name, slug, place, contact, owner). The place is
 * compared by `destinationId` (city and destination name derive from it); partners
 * have none.
 */
export interface ListingCore {
    readonly ownerUserId: string;
    readonly name: string;
    readonly slug: string;
    readonly destinationId: string | null;
    readonly contact: ListingContact;
}

/** Where a listing is, as the events carry it (read for the `next` side only). */
export interface ListingPlace {
    readonly city: string | null;
    readonly destinationName: string | null;
}

/** One side of a listing fact, ready to be compared and serialised. */
export interface ListingSide {
    readonly core: ListingCore;
    /** The contract status (`PublicationStatusEnum` value). */
    readonly status: string;
}

/**
 * Builds the drafts of one listing fact from both sides already mapped (spec 7.3,
 * 8.2, 8.6), shared by the three listing tables and partners.
 *
 * - `previous` null (an INSERT, or a partner that just got its first owner) →
 *   `listing.created` with `previousStatus: null`.
 * - status changed → `listing.status_changed` with `previousStatus`.
 * - core changed → `listing.updated` with `previousStatus: null`.
 *
 * Both can come from one UPDATE: two events, each with its own natural key.
 *
 * @param input - The fact, vertical, both sides, and the place and public URL of `next`.
 * @returns The drafts, possibly none.
 */
export function buildListingDrafts(input: {
    readonly fact: IntegrationFact;
    readonly vertical: IntegrationListingVerticalName;
    readonly previous: ListingSide | null;
    readonly next: ListingSide;
    readonly place: ListingPlace;
    readonly publicUrl: string | null;
}): readonly IntegrationEventDraft[] {
    const { fact, vertical, previous, next } = input;
    const listingId = fact.rowId;
    // The four listing verticals are VerticalEnum values (same strings).
    const subject = { userId: next.core.ownerUserId, vertical: vertical as VerticalEnum };
    const data = (previousStatus: string | null): ListingCreatedData => ({
        listingId,
        vertical,
        ownerUserId: next.core.ownerUserId,
        name: next.core.name,
        slug: next.core.slug,
        publicUrl: input.publicUrl,
        city: input.place.city,
        destinationName: input.place.destinationName,
        email: next.core.contact.email,
        phone: next.core.contact.phone,
        whatsapp: next.core.contact.whatsapp,
        // The status values come from the database; a value outside the enum fails
        // the draft's schema and quarantines it, which is what it must do.
        status: next.status as ListingCreatedData['status'],
        previousStatus: previousStatus as ListingCreatedData['previousStatus']
    });

    if (previous === null) {
        return [
            {
                type: 'listing.created',
                occurredAt: fact.capturedAt,
                subject,
                naturalKey: `listing.created:${vertical}:${listingId}`,
                data: data(null)
            }
        ];
    }

    const drafts: IntegrationEventDraft[] = [];
    if (previous.status !== next.status) {
        drafts.push({
            type: 'listing.status_changed',
            occurredAt: fact.capturedAt,
            subject,
            naturalKey: `listing.status_changed:${vertical}:${listingId}:${previous.status}:${next.status}:${fact.txid}:${fact.id}`,
            data: data(previous.status)
        });
    }
    if (!sameJson({ a: previous.core, b: next.core })) {
        drafts.push({
            type: 'listing.updated',
            occurredAt: fact.capturedAt,
            subject,
            naturalKey: `listing.updated:${vertical}:${listingId}:${fact.txid}:${fact.id}`,
            data: data(null)
        });
    }
    return drafts;
}
