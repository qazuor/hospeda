import type { SidebarInput } from './sidebar-input';

/**
 * Contenido: what Hospeda publishes, its comments, its QR codes and the tags (HOS-4183).
 */
export const contenidoSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'posts-list',
            label: 'Blog',
            icon: 'PostIcon',
            route: '/contenido/blog',
            permissions: ['POST_VIEW_ALL'],
            onMissing: 'hide',
            aliases: ['Posts', 'Notas']
        },
        {
            type: 'link',
            id: 'eventos-list',
            label: 'Eventos',
            icon: 'EventIcon',
            route: '/contenido/eventos',
            permissions: ['EVENT_VIEW_ALL'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'locaciones',
            label: 'Lugares',
            icon: 'EventLocationIcon',
            route: '/contenido/lugares',
            permissions: ['EVENT_LOCATION_VIEW', 'EVENT_LOCATION_CREATE'],
            onMissing: 'hide',
            aliases: ['Locaciones']
        },
        {
            type: 'link',
            id: 'organizadores',
            label: 'Organizadores',
            icon: 'EventOrganizerIcon',
            route: '/contenido/organizadores',
            permissions: ['EVENT_ORGANIZER_VIEW', 'EVENT_ORGANIZER_CREATE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'comments',
            label: 'Comentarios',
            icon: 'ChatIcon',
            route: '/contenido/comentarios',
            permissions: ['EVENT_COMMENT_VIEW', 'POST_COMMENT_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'qr-codes',
            label: 'Códigos QR',
            icon: 'QrCodeIcon',
            route: '/contenido/codigos-qr',
            permissions: ['QR_CODE_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'group',
            id: 'etiquetas',
            label: 'Etiquetas',
            icon: 'TagsIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'post-tags',
                    label: 'Etiquetas del blog',
                    icon: 'TagsIcon',
                    route: '/contenido/etiquetas/blog',
                    permissions: ['POST_TAG_VIEW', 'POST_TAG_CREATE'],
                    onMissing: 'hide',
                    aliases: ['Tags de blog']
                },
                {
                    type: 'link',
                    id: 'system-tags',
                    label: 'Etiquetas del sistema',
                    icon: 'TagIcon',
                    route: '/contenido/etiquetas/sistema',
                    permissions: ['TAG_SYSTEM_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Tags de sistema']
                },
                {
                    type: 'link',
                    id: 'internal-tags',
                    label: 'Etiquetas internas',
                    icon: 'TagIcon',
                    route: '/contenido/etiquetas/internas',
                    permissions: ['TAG_INTERNAL_VIEW'],
                    onMissing: 'hide',
                    aliases: ['Tags internos']
                },
                {
                    type: 'link',
                    id: 'user-tag-moderation',
                    label: 'Etiquetas de usuarios',
                    icon: 'TagsIcon',
                    route: '/contenido/etiquetas/usuarios',
                    permissions: ['TAG_VIEW_ALL_USER_TAGS'],
                    onMissing: 'hide',
                    aliases: ['Moderación de tags']
                }
            ]
        }
    ]
};
