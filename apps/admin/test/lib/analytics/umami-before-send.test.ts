/** No request of the tracker carries what a person searched for (HOS-3250). */

import { describe, expect, it } from 'vitest';
import { umamiBeforeSend } from '@/lib/analytics/umami-before-send';

describe('umamiBeforeSend', () => {
    it('should hide the searched text in the address and the referrer, and keep the rest', () => {
        const payload = {
            website: 'w',
            name: 'admin_tour_completed',
            url: '/clientes/propuestas?page=1&q=ana%40example.test',
            referrer: 'https://admin.test/pendientes/consultas?guestEmail=ana%40example.test',
            data: { role: null }
        };
        expect(umamiBeforeSend('event', payload)).toEqual({
            ...payload,
            url: '/clientes/propuestas?page=1&q=[oculto]',
            referrer: 'https://admin.test/pendientes/consultas?guestEmail=[oculto]'
        });
        expect(payload.url).toContain('ana');
    });

    it.each([null, undefined, 'text'])('should pass %s as it is', (payload) => {
        expect(umamiBeforeSend('event', payload)).toBe(payload);
    });
});
