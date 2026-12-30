/**
 * The calendars of the origins of a merge (HOS-55, U13.9): their connections, export links and
 * occupied days pass to the unit of each one. No provider is called: a connection keeps its
 * credential and a link its token, so nothing has to be connected or pasted again.
 *
 * @module services/accommodation-conversion/steps/move-calendars
 */
import { moveCalendarToUnit } from '../../accommodation-unit/family-first-group';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';

/**
 * Passes the calendar of each origin to its unit of the listing that stays.
 *
 * A sync that was running shares the listing before it writes, so it either ended, and its days
 * move here, or it waits for this transaction and then no longer finds its connection there.
 *
 * @param ctx - The context of the application, which holds the calendars of the owner and the
 *   listings
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` when a listing out of the merge reads the
 *   same calendar
 */
export async function moveCalendars(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion } = ctx;
    const { source, plan } = checkedConversion(ctx);
    for (const { id: unitId, sourceListingId } of plan.units) {
        if (sourceListingId === null || sourceListingId === source.targetId) continue;
        await moveCalendarToUnit({
            accommodationId: sourceListingId,
            toAccommodationId: source.targetId,
            ownerId: conversion.ownerId,
            unitId,
            tx
        });
    }
}
