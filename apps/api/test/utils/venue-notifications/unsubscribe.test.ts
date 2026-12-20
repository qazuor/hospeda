/**
 * Unit tests for the unsubscribe write of the venue notices (HOS-2267 6.5), over a
 * stubbed Drizzle chain: what matters is which table is hit and what is stamped.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const select = vi.fn();
const update = vi.fn();
const set = vi.fn();
const returning = vi.fn();

const tables = vi.hoisted(() => ({
    venueEventSubscriptions: { id: 'id', userId: 'user_id', deletedAt: 'deleted_at', tag: 'sub' },
    venueFollows: { id: 'id', userId: 'user_id', deletedAt: 'deleted_at', tag: 'follow' }
}));

vi.mock('@repo/db', () => {
    return {
        ...tables,
        getDb: () => ({
            select: () => ({
                from: (table: unknown) => ({ where: () => ({ limit: () => select(table) }) })
            }),
            update: (table: unknown) => {
                update(table);
                return {
                    set: (values: unknown) => {
                        set(values);
                        return { where: () => ({ returning }) };
                    }
                };
            }
        })
    };
});

import { venueEventSubscriptions, venueFollows } from '@repo/db';
import { applyVenueNotificationUnsubscribe } from '../../../src/utils/venue-notifications/unsubscribe';

const ID = '3f1c7a52-9d0e-4b6a-8c11-5a2e7b9d4f01';
const USER = '0b9f2d4e-1111-4222-8333-444455556666';
const NOW = new Date('2026-12-20T12:00:00Z');

beforeEach(() => {
    for (const fn of [select, update, set, returning]) fn.mockReset();
});

describe('applyVenueNotificationUnsubscribe', () => {
    it('soft-deletes a live subscription and stamps the row owner', async () => {
        select.mockResolvedValue([{ userId: USER, deletedAt: null }]);
        returning.mockResolvedValue([{ id: ID }]);

        const outcome = await applyVenueNotificationUnsubscribe({
            id: ID,
            kind: 'venue_event',
            now: NOW
        });

        expect(outcome).toBe('unsubscribed');
        expect(update).toHaveBeenCalledWith(venueEventSubscriptions);
        expect(set).toHaveBeenCalledWith({ deletedAt: NOW, deletedById: USER, updatedAt: NOW });
    });

    it('targets the follow table for a venue_follow token', async () => {
        select.mockResolvedValue([{ userId: USER, deletedAt: null }]);
        returning.mockResolvedValue([{ id: ID }]);

        await applyVenueNotificationUnsubscribe({ id: ID, kind: 'venue_follow', now: NOW });

        expect(update).toHaveBeenCalledWith(venueFollows);
    });

    it('writes nothing when the row is already deleted', async () => {
        select.mockResolvedValue([{ userId: USER, deletedAt: NOW }]);

        const outcome = await applyVenueNotificationUnsubscribe({ id: ID, kind: 'venue_event' });

        expect(outcome).toBe('already_unsubscribed');
        expect(update).not.toHaveBeenCalled();
    });

    it('writes nothing when the row does not exist', async () => {
        select.mockResolvedValue([]);

        const outcome = await applyVenueNotificationUnsubscribe({ id: ID, kind: 'venue_follow' });

        expect(outcome).toBe('already_unsubscribed');
        expect(update).not.toHaveBeenCalled();
    });

    it('reports already_unsubscribed when a concurrent call closed it first', async () => {
        select.mockResolvedValue([{ userId: USER, deletedAt: null }]);
        returning.mockResolvedValue([]);

        const outcome = await applyVenueNotificationUnsubscribe({ id: ID, kind: 'venue_event' });

        expect(outcome).toBe('already_unsubscribed');
    });
});
