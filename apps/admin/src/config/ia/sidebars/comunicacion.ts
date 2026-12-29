import type { SidebarInput } from './sidebar-input';

/**
 * Comunicación: what Hospeda sends or announces (HOS-4182).
 */
export const comunicacionSidebar: SidebarInput = {
    items: [
        {
            type: 'group',
            id: 'newsletter',
            label: 'Newsletter',
            icon: 'NewsletterIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'campanas',
                    label: 'Campañas',
                    icon: 'ListIcon',
                    route: '/newsletter/campaigns',
                    permissions: ['NEWSLETTER_CAMPAIGN_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'plantillas-recurrentes',
                    label: 'Envíos recurrentes',
                    icon: 'NewsletterIcon',
                    route: '/newsletter/schedules',
                    permissions: ['NEWSLETTER_SCHEDULE_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Plantillas recurrentes']
                },
                {
                    type: 'link',
                    id: 'suscriptores',
                    label: 'Suscriptores',
                    icon: 'UsersIcon',
                    route: '/newsletter/subscribers',
                    permissions: ['NEWSLETTER_SUBSCRIBER_VIEW'],
                    onMissing: 'hide'
                }
            ]
        },
        {
            type: 'group',
            id: 'direct-emails',
            label: 'Correos directos',
            icon: 'MailIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'direct-emails-history',
                    label: 'Historial',
                    icon: 'ListIcon',
                    route: '/direct-emails',
                    permissions: ['DIRECT_EMAIL_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Correos directos']
                },
                {
                    type: 'link',
                    id: 'direct-emails-new',
                    label: 'Nuevo',
                    icon: 'AddIcon',
                    route: '/direct-emails/new',
                    permissions: ['DIRECT_EMAIL_SEND'],
                    onMissing: 'hide',
                    aliases: ['Nuevo correo']
                },
                {
                    type: 'link',
                    id: 'direct-emails-templates',
                    label: 'Plantillas',
                    icon: 'FileTextIcon',
                    route: '/direct-emails/templates',
                    permissions: ['DIRECT_EMAIL_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Plantillas de correos']
                },
                {
                    type: 'link',
                    id: 'direct-emails-suppressions',
                    label: 'Bajas',
                    icon: 'ShieldIcon',
                    route: '/direct-emails/suppressions',
                    permissions: ['DIRECT_EMAIL_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Bajas de correos']
                }
            ]
        },
        {
            type: 'link',
            id: 'announcements',
            label: 'Avisos globales',
            icon: 'NotificationIcon',
            route: '/platform/critical/announcements',
            permissions: ['MAINTENANCE_MODE_WRITE'],
            onMissing: 'hide',
            aliases: ['Anuncios globales']
        },
        {
            type: 'link',
            id: 'email-previews',
            label: 'Vista previa de correos',
            icon: 'MailIcon',
            route: '/platform/emails',
            permissions: ['NOTIFICATION_TEMPLATE_PREVIEW'],
            onMissing: 'hide',
            aliases: ['Emails']
        }
    ]
};
