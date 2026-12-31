import { PermissionEnum as P } from '@repo/schemas';

interface Page {
    readonly suffix?: string;
    readonly oldSuffix?: string;
    readonly index?: boolean;
    readonly permission: P;
    readonly title: string;
    readonly itemId?: string;
    readonly clientGate?: boolean;
    readonly query?: string;
    readonly search?: Readonly<Record<string, string | number>>;
    readonly filter?: string;
}

interface Family {
    readonly old: readonly string[];
    readonly base: string;
    readonly itemId: string;
    readonly pages: readonly Page[];
}

const schedules = 'admin-pages.marketing.newsletter.schedules';
const families: readonly Family[] = [
    {
        old: ['newsletter', 'campaigns'],
        base: '/comunicacion/newsletter/campanas',
        itemId: 'campanas',
        pages: [
            {
                index: true,
                permission: P.NEWSLETTER_CAMPAIGN_VIEW,
                title: 'admin-newsletter.campaigns.title',
                clientGate: true,
                filter: '#campaign-status-filter'
            },
            {
                suffix: '/new',
                permission: P.NEWSLETTER_CAMPAIGN_WRITE,
                title: 'admin-newsletter.campaigns.newCampaign'
            },
            {
                suffix: '/$campaignId',
                permission: P.NEWSLETTER_CAMPAIGN_VIEW,
                title: 'Example record'
            }
        ]
    },
    {
        old: ['newsletter', 'schedules'],
        base: '/comunicacion/newsletter/recurrentes',
        itemId: 'plantillas-recurrentes',
        pages: [
            {
                index: true,
                permission: P.NEWSLETTER_SCHEDULE_VIEW,
                title: `${schedules}.title`,
                clientGate: true
            },
            {
                suffix: '/new',
                permission: P.NEWSLETTER_SCHEDULE_WRITE,
                title: `${schedules}.new`,
                clientGate: true
            },
            {
                suffix: '/$scheduleId',
                permission: P.NEWSLETTER_SCHEDULE_VIEW,
                title: 'Example record',
                clientGate: true
            },
            {
                suffix: '/$scheduleId_/runs/$runId',
                permission: P.NEWSLETTER_SCHEDULE_VIEW,
                title: `${schedules}.runDetail`,
                clientGate: true
            }
        ]
    },
    {
        old: ['newsletter', 'subscribers'],
        base: '/comunicacion/newsletter/suscriptores',
        itemId: 'suscriptores',
        pages: [
            {
                index: true,
                permission: P.NEWSLETTER_SUBSCRIBER_VIEW,
                title: 'admin-newsletter.subscribers.title',
                clientGate: true
            }
        ]
    },
    {
        old: ['direct-emails'],
        base: '/comunicacion/correos',
        itemId: 'direct-emails-history',
        pages: [
            {
                index: true,
                permission: P.DIRECT_EMAIL_VIEW,
                title: 'admin-direct-email.list.title',
                filter: '[aria-label="admin-direct-email.list.searchLabel"]'
            },
            {
                suffix: '/$messageId',
                permission: P.DIRECT_EMAIL_VIEW,
                title: 'admin-direct-email.detail.title'
            },
            {
                suffix: '/new',
                permission: P.DIRECT_EMAIL_SEND,
                title: 'admin-direct-email.compose.title',
                itemId: 'direct-emails-new'
            },
            {
                suffix: '/bajas',
                oldSuffix: '/suppressions',
                permission: P.DIRECT_EMAIL_VIEW,
                title: 'admin-direct-email.suppressions.title',
                itemId: 'direct-emails-suppressions'
            },
            {
                suffix: '/plantillas',
                oldSuffix: '/templates',
                permission: P.DIRECT_EMAIL_VIEW,
                title: 'admin-direct-email.templates.title',
                itemId: 'direct-emails-templates'
            }
        ]
    },
    {
        old: ['platform', 'critical', 'announcements'],
        base: '/comunicacion/avisos',
        itemId: 'announcements',
        pages: [
            { index: true, permission: P.MAINTENANCE_MODE_WRITE, title: 'Avisos globales' },
            {
                suffix: '/new',
                permission: P.MAINTENANCE_MODE_WRITE,
                title: 'admin-pages.announcements.form.createTitle'
            },
            {
                suffix: '/$id_/edit',
                permission: P.MAINTENANCE_MODE_WRITE,
                title: 'admin-pages.announcements.form.editTitle'
            }
        ]
    },
    {
        old: ['platform', 'emails'],
        base: '/comunicacion/vista-previa',
        itemId: 'email-previews',
        pages: [
            {
                index: true,
                permission: P.NOTIFICATION_TEMPLATE_PREVIEW,
                title: 'admin-pages.emailPreviews.title',
                clientGate: true
            }
        ]
    },
    {
        old: ['ai', 'conversations'],
        base: '/ia/conversaciones',
        itemId: 'ai-conversations',
        pages: [
            {
                index: true,
                permission: P.AI_CONVERSATION_VIEW_ANY,
                title: 'admin-pages.ai.conversations.title',
                query: '?from=2026-01-01',
                search: { from: '2026-01-01' }
            },
            {
                suffix: '/$id',
                permission: P.AI_CONVERSATION_VIEW_ANY,
                title: 'admin-pages.ai.conversations.detail.title'
            }
        ]
    },
    ...(
        [
            ['credentials', 'credenciales', 'Credenciales IA'],
            ['playground', 'playground', 'Playground IA'],
            ['prompts', 'prompts', 'Prompts IA'],
            ['settings', 'ajustes', 'Ajustes'],
            ['usage', 'consumo', 'admin-pages.ai.usage.title'],
            ['whatsapp-spend', 'gasto-whatsapp', 'admin-pages.whatsappSpend.title']
        ] as const
    ).map(([old, path, title]) => ({
        old: ['ai', old],
        base: `/ia/${path}`,
        itemId: `ai-${old}`,
        pages: [
            {
                permission: P.AI_SETTINGS_MANAGE,
                title,
                ...(old === 'usage' && {
                    query: '?year=2026&month=1',
                    search: { year: 2026, month: 1 }
                })
            }
        ]
    }))
];

function concrete(suffix: string) {
    return suffix.replace(/\$\w+/g, 'example');
}

/** Expected URL, title, access and navigation for each moved page. */
export const communicationAndAiCases = families.flatMap(({ old, base, itemId, pages }) =>
    pages.map(({ suffix = '', oldSuffix = suffix, index, clientGate, ...page }) => ({
        ...page,
        oldPath: `/${old.join('/')}${concrete(oldSuffix)}`,
        path: `${base}${concrete(suffix)}`,
        routeId: `/_authed${base}${suffix}${index ? '/' : ''}`,
        sectionId: old[0] === 'ai' ? 'ia' : 'comunicacion',
        itemId: page.itemId ?? itemId,
        denied: clientGate ? '/pendientes' : '/auth/forbidden'
    }))
);
