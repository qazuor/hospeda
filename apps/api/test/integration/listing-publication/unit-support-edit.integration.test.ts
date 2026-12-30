/**
 * Support changes the units of a client over the real routes (HOS-4476): what is registered and
 * what the owner is told.
 */
import { emailOutbox, eq, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
});

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createOwner,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { seedUnits } from './unit-publication.helpers';
import { callAs, editsOf, unitOwner } from './unit-visibility.helpers';

const app = initApp();
let ownerId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    ownerId = await unitOwner();
});
afterAll(async () => testDb.teardown());

describe('support edits the units of a client on the website (AC-19.2)', () => {
    it('leaves the event with the reason, and the owner sees it as in any listing', async () => {
        const seeded = await seedUnits({ ownerId, published: 2 });
        const support = (await createOwner()).id;
        const asSupport = (method: string, path: string, body: unknown) =>
            app.request(`/api/v1/protected/accommodations/${seeded.listingId}/${path}`, {
                method,
                headers: {
                    ...actorHeaders({
                        id: support,
                        role: RoleEnum.ADMIN,
                        permissions: [
                            PermissionEnum.ACCOMMODATION_UPDATE_ANY,
                            PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
                        ]
                    }),
                    'x-action-reason': 'La clienta lo pidió por teléfono'
                },
                body: JSON.stringify(body)
            });

        const hidden = await asSupport('POST', 'units/visibility', {
            publish: [],
            hide: seeded.published.slice(0, 1)
        });
        const priced = await asSupport('PATCH', `unit-groups/${seeded.groupId}`, {
            version: 1,
            price: 77_000
        });

        expect([hidden.status, priced.status]).toEqual([200, 200]);
        expect(await editsOf(seeded.listingId)).toEqual([
            { actorType: 'admin', actorId: support, fields: ['units'] },
            { actorType: 'admin', actorId: support, fields: ['unitGroups'] }
        ]);
        const { data } = await callAs(
            app,
            { id: ownerId },
            'GET',
            `${seeded.listingId}/support-edits`
        );
        expect(data?.items).toMatchObject([{ parts: ['units'] }, { parts: ['units'] }]);
        const emails = await getDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, ownerId));
        expect(emails).toEqual([]);
    });
});
