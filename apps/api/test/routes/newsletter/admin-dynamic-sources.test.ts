import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { adminDynamicSourcesRoute } from '../../../src/routes/newsletter/admin/dynamic-sources';
import type { AppBindings } from '../../../src/types';
import { handleRouteError } from '../../../src/utils/response-helpers';

function buildApp(input: { allowed: boolean }) {
    const app = new Hono<AppBindings>();
    app.onError((error, ctx) => handleRouteError(error, ctx));
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            roles: [RoleEnum.ADMIN],
            emailVerified: true,
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                ...(input.allowed ? [PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW] : [])
            ]
        });
        await next();
    });
    app.route('/api/v1/admin/newsletter', adminDynamicSourcesRoute);
    return app;
}

describe('GET /dynamic-sources', () => {
    it('publishes listing sources with per-type availability', async () => {
        const featuredListingSources = ['most_viewed', 'newest', 'top_rated', 'featured'].map(
            (source) => ({ source, enabled: true })
        );
        const contentSources = ['newest', 'most_viewed'].map((source) => ({
            source,
            enabled: true
        }));
        const response = await buildApp({ allowed: true }).request(
            '/api/v1/admin/newsletter/dynamic-sources'
        );
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            entityTypes: [
                {
                    entityType: 'ACCOMMODATION',
                    enabled: true,
                    sources: featuredListingSources
                },
                { entityType: 'VENUE', enabled: true, sources: featuredListingSources },
                { entityType: 'POST', enabled: true, sources: contentSources },
                { entityType: 'EVENT', enabled: true, sources: contentSources },
                { entityType: 'EXPERIENCE', enabled: true, sources: featuredListingSources },
                { entityType: 'PARTNER', enabled: true, sources: contentSources },
                {
                    entityType: 'WHATS_NEW',
                    enabled: true,
                    sources: [{ source: 'published_since_last_edition', enabled: true }]
                }
            ]
        });
    });
    it('requires the campaign-list read permission', async () => {
        const response = await buildApp({ allowed: false }).request(
            '/api/v1/admin/newsletter/dynamic-sources'
        );
        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe('FORBIDDEN');
    });
});
