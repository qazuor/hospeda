import { describe, expect, it } from 'vitest';
import {
    areaOfWrite,
    areasByStay
} from '../../../src/services/accountAccess/account-access-areas.js';

const P = '/api/v1/protected';

describe('areaOfWrite', () => {
    it.each([
        [`PATCH ${P}/accommodations/:id`, 'LISTINGS'],
        [`PUT ${P}/venues/:id/menu`, 'LISTINGS'],
        [`POST ${P}/accommodations/:id/media`, 'PHOTOS'],
        [`POST ${P}/venues/:id/menu-item-photo`, 'PHOTOS'],
        [`PUT ${P}/venues/:id/reviews/:reviewId/reply`, 'REVIEWS'],
        [`POST ${P}/conversations/:id/messages`, 'MESSAGES'],
        [`POST ${P}/venues/:id/reservations/:reservationId/accept`, 'RESERVATIONS'],
        [`POST ${P}/venues/:id/promotions`, 'PROMOTIONS'],
        [`POST ${P}/owner-promotions`, 'PROMOTIONS'],
        [`PATCH ${P}/posts/:id`, 'CONTENT'],
        [`PATCH ${P}/users/:id`, 'PROFILE'],
        [`POST ${P}/something-new`, 'OTHER']
    ])('%s is %s', (message, area) => {
        expect(areaOfWrite({ message })).toBe(area);
    });
});

describe('areasByStay', () => {
    it('groups by stay without repeating a part', () => {
        const result = areasByStay({
            writes: [
                { accessSessionId: 'a', message: `PATCH ${P}/venues/:id` },
                { accessSessionId: 'a', message: `PUT ${P}/venues/:id/menu` },
                { accessSessionId: 'a', message: `POST ${P}/venues/:id/media` },
                { accessSessionId: 'b', message: `PATCH ${P}/users/:id` },
                { accessSessionId: null, message: `PATCH ${P}/users/:id` }
            ]
        });

        expect([...result]).toEqual([
            ['a', ['LISTINGS', 'PHOTOS']],
            ['b', ['PROFILE']]
        ]);
    });
});
