import { existsSync, readFileSync } from 'node:fs';
import { trans } from '@repo/i18n';
import { PendingQueueKeySchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { calendarSearchSchema } from '@/features/calendar-connections/hooks';
import { photoQueueSearch } from '@/features/moderation-queue/hooks/usePhotoReviewQueue';
import { reviewQueueSearch } from '@/features/moderation-queue/hooks/useReviewQueue';
import { videoQueueSearch } from '@/features/moderation-queue/hooks/useVideoReviewQueue';
import { QUEUE_CATALOG } from '@/features/pending-work/queue-catalog';

describe('Pending work queue catalog', () => {
    it('links recent Sentry issues to Errors', () => {
        expect(QUEUE_CATALOG.sentryIssues).toMatchObject({ to: '/plataforma/errores', search: {} });
    });
    it('links calendar errors to the active-only error list', () => {
        const queue = QUEUE_CATALOG.calendarErrors;
        expect(queue.to).toBe('/plataforma/calendarios');
        expect(calendarSearchSchema.parse(queue.search)).toMatchObject({
            status: 'ERROR',
            isActive: true
        });
    });
    it.each([
        ['destinationReviews', 'destinos', undefined],
        ['accommodationReviews', 'alojamientos', undefined],
        ['venueReviews', 'locales', undefined],
        ['experienceReviews', 'experiencias', undefined],
        ['accommodationReviewReplies', 'alojamientos', 'respuestas'],
        ['venueReviewReplies', 'locales', 'respuestas'],
        ['experienceReviewReplies', 'experiencias', 'respuestas']
    ] as const)('opens %s in the matching pending review view', (key, tipo, vista) => {
        const queue = QUEUE_CATALOG[key];
        expect(queue).toMatchObject({ to: '/pendientes/resenas', urgency: 'rest' });
        expect(reviewQueueSearch.parse(queue.search)).toMatchObject({ tipo, estado: 'PENDING' });
        expect(reviewQueueSearch.parse(queue.search).vista).toBe(vista);
    });

    it('opens both host-trade sections with only pending work', () => {
        expect(QUEUE_CATALOG.hostTradeReviews).toMatchObject({
            to: '/clientes/oficios/moderacion',
            search: { estado: 'PENDING' },
            urgency: 'rest'
        });
    });
    it('opens the pending media queues on all listing types', () => {
        expect(QUEUE_CATALOG.photos).toMatchObject({ to: '/pendientes/fotos', urgency: 'rest' });
        expect(photoQueueSearch.parse(QUEUE_CATALOG.photos.search)).toEqual({ page: 1 });
        expect(QUEUE_CATALOG.videos).toMatchObject({ to: '/pendientes/videos', urgency: 'rest' });
        expect(videoQueueSearch.parse(QUEUE_CATALOG.videos.search)).toEqual({
            vertical: 'all',
            page: 1
        });
    });
    it('opens guest conversations and cron jobs with actionable filters', () => {
        expect(QUEUE_CATALOG.conversations).toMatchObject({
            to: '/pendientes/consultas',
            search: { conversationStatus: 'PENDING_OWNER' },
            urgency: 'money'
        });
        expect(QUEUE_CATALOG.failedJobs).toMatchObject({
            to: '/plataforma/tareas',
            search: { estado: 'con-fallas' },
            urgency: 'rest'
        });
    });

    it('opens owner-reported fixes and the repeated-address report', () => {
        expect(QUEUE_CATALOG.fixRequests).toMatchObject({
            to: '/pendientes/arreglos',
            search: { ownerReported: 'yes' },
            urgency: 'rest'
        });
        expect(QUEUE_CATALOG.locationDuplicates).toMatchObject({
            to: '/pendientes/direcciones-repetidas',
            search: {},
            urgency: 'rest'
        });
    });
    it.each([
        ['accommodationLocationExceptions', 'accommodations'],
        ['venueLocationExceptions', 'venues']
    ] as const)('opens %s on its own vertical', (key, vertical) => {
        expect(QUEUE_CATALOG[key]).toMatchObject({
            to: '/pendientes/excepciones-de-ubicacion',
            search: { vertical },
            urgency: 'rest'
        });
    });
    it('opens partner content filtered and labels its age as approximate', () => {
        expect(QUEUE_CATALOG.partnerContent).toMatchObject({
            to: '/clientes/aliados',
            search: { contentReviewState: 'pending' },
            approximateAge: true
        });
        expect(QUEUE_CATALOG.partnerApplications).toMatchObject({
            to: '/clientes/aliados/postulaciones',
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
            to: '/plataforma/integraciones',
            search: { solapa: 'entregas', estado: 'dead' }
        });
        expect(QUEUE_CATALOG.failedIntegrations.search).not.toHaveProperty('clientId');
    });
    it('links WhatsApp reviews to the list that opens on pending requests', () => {
        expect(QUEUE_CATALOG.whatsappLinkReviews).toMatchObject({
            to: '/pendientes/vinculos-whatsapp',
            search: {}
        });
    });
    it('links alliance leads to the unresolved filter', () => {
        expect(QUEUE_CATALOG.allianceLeads).toMatchObject({
            to: '/clientes/aliados/contactos',
            search: { unresolved: true }
        });
    });
    it('links proposed and stuck refunds to their dedicated sections', () => {
        expect(QUEUE_CATALOG.proposedRefunds).toMatchObject({
            to: '/clientes/devoluciones',
            search: {},
            urgency: 'money'
        });
        expect(QUEUE_CATALOG.stuckRefunds).toMatchObject({
            to: '/clientes/devoluciones',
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
            to: '/clientes/conciliacion',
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
