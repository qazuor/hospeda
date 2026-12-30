import type { SidebarInput } from './sidebar-input';

/** Operator queues that are not part of a business section. */
export const pendientesSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'pending-photos',
            label: 'Fotos',
            icon: 'ListIcon',
            route: '/pendientes/fotos',
            permissions: ['LISTING_MODERATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'pending-reviews',
            label: 'Reseñas',
            icon: 'ListIcon',
            route: '/pendientes/resenas',
            permissions: [
                'DESTINATION_REVIEW_VIEW',
                'ACCOMMODATION_REVIEW_VIEW',
                'VENUE_MODERATE_REVIEW',
                'EXPERIENCE_MODERATE_REVIEW'
            ],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'pending-videos',
            label: 'Videos',
            icon: 'ListIcon',
            route: '/pendientes/videos',
            permissions: ['LISTING_MODERATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'pending-work',
            label: 'Bandeja',
            icon: 'LogsIcon',
            route: '/pendientes',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'conversations-inbox',
            label: 'Consultas',
            icon: 'MailIcon',
            route: '/pendientes/consultas',
            permissions: ['CONVERSATION_VIEW_OWN', 'CONVERSATION_VIEW_ALL'],
            onMissing: 'hide',
            aliases: ['Conversaciones', 'Inbox']
        },
        {
            type: 'link',
            id: 'fix-requests',
            label: 'Arreglos informados',
            icon: 'ListIcon',
            route: '/content/fix-requests',
            permissions: ['LISTING_MODERATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'location-exception-requests',
            label: 'Excepciones de ubicación',
            icon: 'ShieldAlertIcon',
            route: '/platform/location-exception-requests',
            permissions: ['LISTING_LOCATION_EXCEPTION_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'location-duplicates',
            label: 'Direcciones repetidas',
            icon: 'ShieldAlertIcon',
            route: '/platform/location-duplicates',
            permissions: ['LISTING_LOCATION_EXCEPTION_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-whatsapp-link-reviews',
            label: 'Vínculos de WhatsApp',
            icon: 'ChatIcon',
            route: '/ai/whatsapp-link-reviews',
            permissions: ['WHATSAPP_LINK_REVIEW_MANAGE'],
            onMissing: 'hide'
        }
    ]
};
