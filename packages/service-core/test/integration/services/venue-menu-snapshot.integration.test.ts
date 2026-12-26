import { VenueModel } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import type { QueryConfig, QueryResult } from 'pg';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { getVenueMenu, replaceVenueMenu } from '../../../src/services/venue/venue.menu';
import { closeServiceTestPool, getServiceTestDb, getServiceTestPool, seedVenue } from './helpers';

describe('Venue menu snapshot', () => {
    afterAll(closeServiceTestPool);

    it('keeps sections and their dishes together when a replacement commits during a read', async () => {
        const { venueId, ownerId } = await getServiceTestDb().transaction((tx) => seedVenue(tx));
        const model = new VenueModel();
        const actor = { id: ownerId, roles: [], permissions: [PermissionEnum.VENUE_EDIT_OWN] };
        const save = (name: string, dish: string) =>
            replaceVenueMenu(model, actor, {
                venueId,
                menu: { sections: [{ name, items: [{ name: dish, isAvailable: true }] }] }
            });
        expect((await save('Before', 'Old dish')).error).toBeUndefined();

        // Finish the first menu SELECT, then commit a writer before delivering those
        // rows to the reader. With two SELECTs the next one sees the replacement.
        const pool: {
            query: (config: QueryConfig, values?: unknown[]) => Promise<QueryResult>;
        } = getServiceTestPool();
        const query = pool.query.bind(pool);
        let writerRan = false;
        const spy = vi.spyOn(pool, 'query').mockImplementation(async (config, values) => {
            const result = await query(config, values);
            if (!writerRan && config.text.includes('from "venue_menu_sections"')) {
                writerRan = true;
                expect((await save('After', 'New dish')).error).toBeUndefined();
            }
            return result;
        });
        try {
            const during = await getVenueMenu(model, { venueId });
            expect(writerRan).toBe(true);
            expect(during.error).toBeUndefined();
            expect(during.data?.sections).toMatchObject([
                { name: 'Before', items: [{ name: 'Old dish' }] }
            ]);
            const after = await getVenueMenu(model, { venueId });
            expect(after.data?.sections).toMatchObject([
                { name: 'After', items: [{ name: 'New dish' }] }
            ]);
        } finally {
            spy.mockRestore();
        }
    });
});
