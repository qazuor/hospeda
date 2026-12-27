/** HOS-3792: real admin routes, and what the audit register calls them. */
import { describe, expect, it } from 'vitest';
import { deriveAdminAuditIdentity } from '../../src/middlewares/admin-mutation-audit.identity';

describe('deriveAdminAuditIdentity', () => {
    it.each([
        ['POST', '/api/v1/admin/accommodations', 'accommodations', 'create'],
        ['PUT', '/api/v1/admin/accommodations/:id', 'accommodations', 'update'],
        ['PATCH', '/api/v1/admin/accommodations/:id', 'accommodations', 'update'],
        ['DELETE', '/api/v1/admin/accommodations/:id', 'accommodations', 'delete'],
        ['DELETE', '/api/v1/admin/accommodations/:id/hard', 'accommodations', 'hard'],
        ['POST', '/api/v1/admin/accommodations/:id/restore', 'accommodations', 'restore'],
        ['POST', '/api/v1/admin/users/:id/close-on-request', 'users', 'close-on-request'],
        ['PATCH', '/api/v1/admin/destinations/:id/faqs/reorder', 'destinations', 'reorder'],
        ['PUT', '/api/v1/admin/destinations/:id/faqs/:faqId', 'destinations', 'faqs'],
        ['POST', '/api/v1/admin/newsletter/campaigns/:id/send', 'newsletter', 'send'],
        ['POST', '/api/v1/admin/newsletter/schedules', 'newsletter', 'create'],
        ['PATCH', '/api/v1/admin/conversations/:id/archive', 'conversations', 'archive'],
        ['DELETE', '/api/v1/admin/conversations/:id', 'conversations', 'delete'],
        ['PUT', '/api/v1/admin/ai/translate/override', 'ai', 'update'],
        ['POST', '/api/v1/admin/cron/:jobName', 'cron', 'create'],
        ['patch', '/api/v1/admin/events/:id{[0-9a-f-]+}', 'events', 'update'],
        ['POST', '/api/v1/admin/*', 'unknown', 'create']
    ])('%s %s is %s / %s', (method, routePath, entity, action) => {
        expect(deriveAdminAuditIdentity({ method, routePath })).toEqual({ entity, action });
    });

    it('never exceeds the columns', () => {
        const long = 'x'.repeat(200);
        const identity = deriveAdminAuditIdentity({
            method: 'POST',
            routePath: `/api/v1/admin/${long}/:id/${long}`
        });
        expect(identity.entity).toHaveLength(80);
        expect(identity.action).toHaveLength(80);
    });
});
