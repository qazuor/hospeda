import type { SidebarInput } from './sidebar-input';

/**
 * Catálogo: the three kinds of listing, the places and the listing details (HOS-4183).
 * Creating a record is not a menu entry: it lives in the + button and in the search.
 */
export const catalogoSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'aloj-list',
            label: 'Alojamientos',
            icon: 'AccommodationIcon',
            route: '/catalogo/alojamientos',
            permissions: ['ACCOMMODATION_VIEW_ALL'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'venue-list',
            label: 'Comer y salir',
            icon: 'OffersIcon',
            route: '/catalogo/comer-y-salir',
            permissions: ['VENUE_VIEW_ALL'],
            onMissing: 'hide',
            aliases: ['Gastronomía']
        },
        {
            type: 'link',
            id: 'experience-list',
            label: 'Experiencias',
            icon: 'OffersIcon',
            route: '/catalogo/experiencias',
            permissions: ['EXPERIENCE_VIEW_ALL'],
            onMissing: 'hide'
        },
        {
            type: 'group',
            id: 'lugares',
            label: 'Lugares',
            icon: 'DestinationIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'destinos-list',
                    label: 'Destinos',
                    icon: 'DestinationIcon',
                    route: '/catalogo/destinos',
                    permissions: ['DESTINATION_VIEW_ALL'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'atracciones',
                    label: 'Atracciones',
                    icon: 'MapIcon',
                    route: '/catalogo/atracciones',
                    permissions: ['ATTRACTION_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'puntos-de-interes',
                    label: 'Puntos de interés',
                    icon: 'LocationIcon',
                    route: '/catalogo/puntos-de-interes',
                    permissions: ['POINT_OF_INTEREST_VIEW'],
                    onMissing: 'hide'
                }
            ]
        },
        {
            type: 'group',
            id: 'detalles',
            label: 'Detalles',
            icon: 'CheckCircleIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'amenidades',
                    label: 'Amenidades',
                    icon: 'SettingsIcon',
                    route: '/catalogo/amenidades',
                    permissions: ['AMENITY_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'caracteristicas',
                    label: 'Características',
                    icon: 'CheckCircleIcon',
                    route: '/catalogo/caracteristicas',
                    permissions: ['FEATURE_VIEW'],
                    onMissing: 'hide'
                }
            ]
        }
    ]
};
