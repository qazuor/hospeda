import { existsSync, readFileSync } from 'node:fs';
import { trans } from '@repo/i18n';
import { PendingQueueKeySchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { QUEUE_CATALOG } from '@/features/pending-work/queue-catalog';

describe('Pending work queue catalog', () => {
    it('opens guest conversations and cron jobs with actionable filters', () => {
        expect(QUEUE_CATALOG.conversations).toMatchObject({
            to: '/pendientes/consultas',
            search: { conversationStatus: 'PENDING_OWNER' },
            urgency: 'money'
        });
        expect(QUEUE_CATALOG.failedJobs).toMatchObject({
            to: '/platform/ops/cron',
            search: { estado: 'con-fallas' },
            urgency: 'rest'
        });
    });

    it('opens owner-reported fixes and the repeated-address report', () => {
        expect(QUEUE_CATALOG.fixRequests).toMatchObject({
            to: '/content/fix-requests',
            search: { ownerReported: 'yes' },
            urgency: 'rest'
        });
        expect(QUEUE_CATALOG.locationDuplicates).toMatchObject({
            to: '/platform/location-duplicates',
            search: {},
            urgency: 'rest'
        });
    });
    it.each([
        ['accommodationLocationExceptions', 'accommodations'],
        ['venueLocationExceptions', 'venues']
    ] as const)('opens %s on its own vertical', (key, vertical) => {
        expect(QUEUE_CATALOG[key]).toMatchObject({
            to: '/platform/location-exception-requests',
            search: { vertical },
            urgency: 'rest'
        });
    });
    it('opens partner content filtered and labels its age as approximate', () => {
        expect(QUEUE_CATALOG.partnerContent).toMatchObject({
            to: '/partners',
            search: { contentReviewState: 'pending' },
            approximateAge: true
        });
        expect(QUEUE_CATALOG.partnerApplications).toMatchObject({
            to: '/platform/partner-applications',
            search: {}
        });
    });
    it.each([
        ['postComments', 'POST'],
        ['eventComments', 'EVENT']
    ] as const)('links %s to its own pending comments', (key, entityType) => {
        expect(QUEUE_CATALOG[key]).toMatchObject({
            to: '/contenido/comentarios',
            search: { entityType, moderationState: 'PENDING' }
        });
    });
    it('links dead deliveries across clients to the deliveries tab', () => {
        expect(QUEUE_CATALOG.failedIntegrations).toMatchObject({
            to: '/platform/integrations',
            search: { solapa: 'entregas', estado: 'dead' }
        });
        expect(QUEUE_CATALOG.failedIntegrations.search).not.toHaveProperty('clientId');
    });
    it('links WhatsApp reviews to the list that opens on pending requests', () => {
        expect(QUEUE_CATALOG.whatsappLinkReviews).toMatchObject({
            to: '/ai/whatsapp-link-reviews',
            search: {}
        });
    });
    it('links alliance leads to the unresolved filter', () => {
        expect(QUEUE_CATALOG.allianceLeads).toMatchObject({
            to: '/platform/alliance-leads',
            search: { unresolved: true }
        });
    });
    it('links proposed and stuck refunds to their dedicated sections', () => {
        expect(QUEUE_CATALOG.proposedRefunds).toMatchObject({
            to: '/billing/reconciliation/refunds',
            search: {},
            urgency: 'money'
        });
        expect(QUEUE_CATALOG.stuckRefunds).toMatchObject({
            to: '/billing/reconciliation/refunds',
            hash: 'trabadas',
            search: {},
            urgency: 'money'
        });
        const screen = new URL(
            '../../../src/features/billing-refunds/components/ProposedRefundsScreen.tsx',
            import.meta.url
        );
        expect(readFileSync(screen, 'utf8')).toMatch(/id="trabadas">\s*<StuckRefundsWorkspace/);
    });
    it('links reconciliation to the inherently open-only marks list', () => {
        expect(QUEUE_CATALOG.reconciliationMarks).toMatchObject({
            to: '/billing/reconciliation',
            search: {},
            urgency: 'money'
        });
    });

    it('covers exactly the current API keys', () => {
        expect(Object.keys(QUEUE_CATALOG).sort()).toEqual(
            [...PendingQueueKeySchema.options].sort()
        );
    });

    it.each(
        PendingQueueKeySchema.options
    )('%s is translated, grouped and links to an existing list', (key) => {
        const { labelKey, urgency, to } = QUEUE_CATALOG[key];
        expect(trans.es[labelKey]).toBeTruthy();
        expect(['money', 'rest']).toContain(urgency);
        expect(
            ['/index.tsx', '.tsx'].some((suffix) =>
                existsSync(new URL(`../../../src/routes/_authed${to}${suffix}`, import.meta.url))
            )
        ).toBe(true);
    });
});
