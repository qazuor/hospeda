/**
 * @fileoverview Owner reply to a venue or experience review (HOS-2707): route wiring.
 *
 * Two layers, like the accommodation reply test (HOS-2199). A static guard over
 * the factory source pins the authorization declaration (a mutation that drops
 * the entitlement key or changes the operation would otherwise leave every
 * runtime test green, because `test/setup.ts` mocks `@repo/db` wholesale). A
 * runtime check proves each vertical's routes are registered and refuse a guest.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

const read = (relative: string) =>
    readFileSync(resolve(import.meta.dirname, '../../src/routes', relative), 'utf8');

const adminSource = read('listing-review-reply/admin-routes.ts');

describe.each([
    ['venue', 'venue/protected/reviewReply.ts', 'VENUE', 'venueId'],
    ['experience', 'experience/protected/reviewReply.ts', 'EXPERIENCE', 'experienceId']
])('%s owner reply routes: authorization declaration', (_name, file, vertical, idParam) => {
    const source = read(file);
    const blocks = source.split('createProtectedRoute(').slice(1);

    it('declares the four routes: create, edit, delete, received', () => {
        expect(blocks).toHaveLength(4);
    });

    it('declares EDIT (coverage step 5) on both writes and leaves the respond_reviews gate to the handler, after the 404', () => {
        for (const block of [blocks[0], blocks[1]]) {
            expect(block).toContain("operation: 'EDIT'");
            // The plan gate runs in the handler, AFTER existence and ownership (HTTP order test).
            expect(block).not.toContain('capabilities');
        }
    });

    it('delete and the received list need no plan: READ_OWN, no capability', () => {
        for (const block of [blocks[2], blocks[3]]) {
            expect(block).toContain("operation: 'READ_OWN'");
            expect(block).not.toContain('capabilities');
        }
    });

    it('names the vertical and the id param of the folder it lives in on every route', () => {
        for (const block of blocks) {
            expect(block).toContain(`vertical: VerticalEnum.${vertical}`);
            expect(block).toContain(`idParam: '${idParam}'`);
        }
    });
});

describe('owner reply handlers', () => {
    const shared = read('listing-review-reply/protected-routes.ts');

    it('pass the URL listing id to the service so a foreign review answers 404', () => {
        expect(shared).toContain("const RESPOND_REVIEWS_KEY = 'respond_reviews'");
        expect(shared.match(/listingId: params\[idParam\]/g)?.length).toBe(5);
    });
});

describe('admin reply moderation: authorization declaration', () => {
    it('gates both routes on the permission the vertical hands in, never a role', () => {
        expect(adminSource.match(/anyOfPermissions: \[\[permission\]\]/g)).toHaveLength(2);
        expect(adminSource).toContain("path: '/replies'");
        expect(adminSource).toContain("path: '/replies/{id}/moderate'");
        expect(adminSource).not.toMatch(/UserRole|\.role\b/);
    });

    it.each([
        ['venue/reviews/admin/replies.ts', 'VENUE_MODERATE_REVIEW'],
        ['experience/reviews/admin/replies.ts', 'EXPERIENCE_MODERATE_REVIEW']
    ])('%s wires its own moderate permission', (file, permission) => {
        expect(read(file)).toContain(`permission: PermissionEnum.${permission}`);
    });
});

describe('owner reply routes: runtime registration', () => {
    let app: AppOpenAPI;
    const L = '11111111-1111-4111-8111-111111111111';
    const R = '22222222-2222-4222-8222-222222222222';
    const headers = {
        'user-agent': 'vitest',
        accept: 'application/json',
        'content-type': 'application/json'
    };

    beforeAll(() => {
        app = initApp();
    });

    describe.each(['venues', 'experiences'])('/protected/%s', (segment) => {
        const base = `/api/v1/protected/${segment}/${L}/reviews`;

        it.each([
            'POST',
            'PATCH',
            'DELETE'
        ])('%s reply is registered and refuses a guest', async (method) => {
            const res = await app.request(`${base}/${R}/reply`, {
                method,
                headers,
                body: method === 'DELETE' ? undefined : JSON.stringify({ content: 'Gracias!' })
            });
            expect(res.status).toBe(401);
        });

        it('GET received is registered and refuses a guest', async () => {
            const res = await app.request(`${base}/received`, { method: 'GET', headers });
            expect(res.status).toBe(401);
        });
    });

    describe.each(['venues', 'experiences'])('/admin/%s/reviews/replies', (segment) => {
        it('queue and moderate are registered and refuse a guest', async () => {
            const list = await app.request(`/api/v1/admin/${segment}/reviews/replies`, {
                method: 'GET',
                headers
            });
            const moderate = await app.request(
                `/api/v1/admin/${segment}/reviews/replies/${R}/moderate`,
                { method: 'POST', headers, body: JSON.stringify({ decision: 'REJECTED' }) }
            );
            expect(list.status).toBe(401);
            expect(moderate.status).toBe(401);
        });
    });
});
