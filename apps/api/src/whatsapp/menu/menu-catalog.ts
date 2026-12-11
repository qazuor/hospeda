/**
 * The «menu» catalog of the WhatsApp assistant (HOS-2971): the ONE place that
 * says which categories and actions the menu offers, which agent tools each
 * action needs, and the request each action stands for.
 *
 * - A category holds up to 10 actions; the catalog holds up to 10 categories
 *   (WhatsApp list limits, enforced by a test over the whole catalog).
 * - An action is offered only when EVERY tool it declares is enabled for the
 *   account (the same tool list the agent is given); a category is offered only
 *   when at least one of its actions is.
 * - Tapping an action is equivalent to the owner typing its `prompt`: the text
 *   goes through the normal agent pipeline. Categories are resolved in code.
 * - Tool names are plain strings, never imported constants (see the usage
 *   action); the catalog test checks each one against the real tool list.
 *
 * @module whatsapp/menu/menu-catalog
 */

/** One action of the menu. */
export interface MenuAction {
    /** Stable key, part of the list row id. */
    readonly key: string;
    /** Row title (WhatsApp: at most 24 characters). */
    readonly title: string;
    /** Row description (WhatsApp: at most 72 characters). */
    readonly description: string;
    /** Agent tools the action needs; all must be enabled for it to show. */
    readonly tools: readonly string[];
    /** The request the tap stands for, fed to the agent as the owner's message. */
    readonly prompt: string;
}

/** One category of the menu. */
export interface MenuCategory {
    /** Stable key, part of the list row id. */
    readonly key: string;
    /** Row title (WhatsApp: at most 24 characters). */
    readonly title: string;
    /** Row description (WhatsApp: at most 72 characters). */
    readonly description: string;
    readonly actions: readonly MenuAction[];
}

/** The menu: categories, then actions, in display order. */
export const MENU_CATALOG: readonly MenuCategory[] = [
    {
        key: 'listings',
        title: 'Mis fichas',
        description: 'Tus alojamientos, espacios y experiencias',
        actions: [
            {
                key: 'listings_list',
                title: 'Ver mis fichas',
                description: 'La lista de tus fichas y su estado',
                tools: ['list_my_listings'],
                prompt: 'Mostrame mis fichas.'
            },
            {
                key: 'listing_detail',
                title: 'Detalle de una ficha',
                description: 'Lo que muestra una de tus fichas',
                tools: ['get_listing'],
                prompt: 'Quiero ver el detalle de una de mis fichas.'
            },
            {
                key: 'listing_edit',
                title: 'Editar datos básicos',
                description: 'Nombre, descripción y otros datos de una ficha',
                tools: ['update_listing_basic'],
                prompt: 'Quiero editar los datos básicos de una de mis fichas.'
            },
            {
                key: 'listing_amenities',
                title: 'Ver servicios',
                description: 'Los servicios y comodidades de una ficha',
                tools: ['get_listing_amenities'],
                prompt: 'Quiero ver los servicios y comodidades de una de mis fichas.'
            },
            {
                key: 'listing_amenities_edit',
                title: 'Cambiar servicios',
                description: 'Sumar o quitar servicios de una ficha',
                tools: ['update_listing_amenities'],
                prompt: 'Quiero cambiar los servicios de una de mis fichas.'
            },
            {
                key: 'listing_publication',
                title: 'Publicar o pausar',
                description: 'Mostrar u ocultar una ficha en Hospeda',
                tools: ['set_listing_publication'],
                prompt: 'Quiero publicar o pausar una de mis fichas.'
            },
            {
                key: 'listing_create',
                title: 'Crear una ficha',
                description: 'Cargar una ficha nueva paso a paso',
                tools: ['create_listing'],
                prompt: 'Quiero crear una ficha nueva.'
            }
        ]
    },
    {
        key: 'reviews',
        title: 'Reseñas',
        description: 'Lo que opinan tus huéspedes',
        actions: [
            {
                key: 'reviews_list',
                title: 'Ver mis reseñas',
                description: 'Las últimas reseñas de tus fichas',
                tools: ['list_reviews'],
                prompt: 'Mostrame las últimas reseñas de mis fichas.'
            },
            {
                key: 'review_reply',
                title: 'Responder una reseña',
                description: 'Preparar una respuesta pública a una reseña',
                tools: ['reply_review'],
                prompt: 'Quiero responder una reseña.'
            }
        ]
    },
    {
        key: 'inquiries',
        title: 'Consultas',
        description: 'Mensajes de huéspedes interesados',
        actions: [
            {
                key: 'inquiries_list',
                title: 'Ver mis consultas',
                description: 'Las consultas que te mandaron los huéspedes',
                tools: ['list_inquiries'],
                prompt: 'Mostrame las consultas de huéspedes que tengo.'
            },
            {
                key: 'inquiry_reply',
                title: 'Responder una consulta',
                description: 'Contestarle a un huésped con tus palabras',
                tools: ['reply_inquiry'],
                prompt: 'Quiero responder una consulta de un huésped.'
            }
        ]
    },
    {
        key: 'promotions',
        title: 'Promociones',
        description: 'Tus promociones y descuentos',
        actions: [
            {
                key: 'promotions_list',
                title: 'Ver mis promociones',
                description: 'Las promociones de tus fichas',
                tools: ['list_promotions'],
                prompt: 'Mostrame mis promociones.'
            }
        ]
    },
    {
        key: 'stats',
        title: 'Estadísticas',
        description: 'Cómo les va a tus fichas',
        actions: [
            {
                key: 'owner_summary',
                title: 'Resumen de mi cuenta',
                description: 'Un resumen de tus fichas, consultas y reseñas',
                tools: ['get_owner_summary'],
                prompt: 'Dame un resumen de mi cuenta.'
            },
            {
                key: 'listing_stats',
                title: 'Visitas de una ficha',
                description: 'Vistas y contactos de una de tus fichas',
                tools: ['get_listing_stats'],
                prompt: 'Quiero ver las estadísticas de una de mis fichas.'
            }
        ]
    },
    {
        key: 'plan',
        title: 'Mi plan',
        description: 'Tu plan y tus consultas de WhatsApp',
        actions: [
            {
                key: 'my_plan',
                title: 'Ver mi plan',
                description: 'Qué plan tenés y qué incluye',
                tools: ['get_my_plan'],
                prompt: '¿Qué plan tengo y qué incluye?'
            },
            {
                key: 'plan_prices',
                title: 'Precios de los planes',
                description: 'Cuánto cuesta cada plan',
                tools: ['get_plan_prices'],
                prompt: '¿Cuánto cuestan los planes?'
            },
            {
                key: 'whatsapp_usage',
                title: 'Consultas de WhatsApp',
                description: 'Cuántas consultas usaste y cuántas te quedan',
                // A literal on purpose: importing the tool module here closes an import
                // cycle (linking → welcome → catalog) that leaves the constant undefined
                // while this array is built. The catalog test pins it to the real name.
                tools: ['get_whatsapp_usage'],
                prompt: '¿Cuántas consultas de WhatsApp me quedan?'
            }
        ]
    },
    {
        key: 'benefits',
        title: 'Beneficios',
        description: 'Beneficios entre anfitriones y proveedores',
        actions: [
            {
                key: 'providers_search',
                title: 'Buscar proveedores',
                description: 'Proveedores con beneficios para anfitriones',
                tools: ['search_providers'],
                prompt: 'Quiero buscar proveedores con beneficios.'
            },
            {
                key: 'benefit_usages',
                title: 'Usos de beneficios',
                description: 'Los usos de beneficios que esperan respuesta',
                tools: ['list_benefit_usages'],
                prompt: 'Mostrame los usos de beneficios pendientes.'
            }
        ]
    },
    {
        key: 'help',
        title: 'Ayuda',
        description: 'Dudas sobre cómo usar Hospeda',
        actions: [
            {
                key: 'help_topics',
                title: 'Cómo usar Hospeda',
                description: 'Te explico cómo funciona lo que necesites',
                tools: ['get_help'],
                prompt: 'Necesito ayuda para usar Hospeda. ¿Sobre qué temas me podés ayudar?'
            },
            {
                key: 'my_account',
                title: 'Mi cuenta',
                description: 'Con qué cuenta está vinculado este número',
                tools: ['whoami'],
                prompt: '¿Con qué cuenta de Hospeda está vinculado este número?'
            }
        ]
    }
] as const;

/** Prefix of every menu row id: tells a menu tap from any other button. */
export const MENU_PAYLOAD_PREFIX = 'wa_menu:';

/** Row id of a category (level 1). */
export const menuCategoryId = (key: string): string => `${MENU_PAYLOAD_PREFIX}cat:${key}`;

/** Row id of an action (level 2). */
export const menuActionId = (key: string): string => `${MENU_PAYLOAD_PREFIX}act:${key}`;

/** What a menu row id points at. */
export type MenuPayload =
    | { readonly kind: 'category'; readonly key: string }
    | { readonly kind: 'action'; readonly key: string }
    | { readonly kind: 'unknown' };

/**
 * Whether a button payload belongs to the menu.
 *
 * @param input - `payload`: the stored button payload (`null` for none).
 * @returns `true` for any `wa_menu:` id, known or not.
 */
export function isMenuPayload(input: { readonly payload: string | null }): boolean {
    return input.payload?.startsWith(MENU_PAYLOAD_PREFIX) === true;
}

/**
 * Reads a menu row id.
 *
 * @param input - `payload`: a `wa_menu:` id.
 * @returns The category or action key, or `unknown` for a malformed id.
 */
export function parseMenuPayload(input: { readonly payload: string }): MenuPayload {
    const rest = input.payload.slice(MENU_PAYLOAD_PREFIX.length);
    const [kind, key, ...extra] = rest.split(':');
    if (!key || extra.length > 0) return { kind: 'unknown' };
    if (kind === 'cat') return { kind: 'category', key };
    if (kind === 'act') return { kind: 'action', key };
    return { kind: 'unknown' };
}

/** Removes accents (combining marks after NFD). */
const stripAccents = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '');

/**
 * Whether a text message is the «menu» keyword: case-insensitive, accents
 * stripped, surrounding spaces trimmed («Menu», «MENÚ», « menu »). A sentence
 * that merely contains the word is not the keyword.
 *
 * @param input - `text`: the message body (`null` for none).
 * @returns `true` when the whole message is the keyword.
 */
export function isMenuKeyword(input: { readonly text: string | null }): boolean {
    if (input.text === null) return false;
    return stripAccents(input.text).trim().toLowerCase() === 'menu';
}

/** A category with only the actions the account can use. */
export interface AvailableMenuCategory extends Omit<MenuCategory, 'actions'> {
    readonly actions: readonly MenuAction[];
}

/**
 * The menu the account may see: actions whose tools are all enabled, and the
 * categories that keep at least one of them, in catalog order.
 *
 * @param input - `enabledTools`: names of the tools the agent is given for this
 *   account. `catalog` defaults to {@link MENU_CATALOG}.
 * @returns The available categories.
 */
export function resolveAvailableMenu(input: {
    readonly enabledTools: readonly string[];
    readonly catalog?: readonly MenuCategory[];
}): readonly AvailableMenuCategory[] {
    const enabled = new Set(input.enabledTools);
    return (input.catalog ?? MENU_CATALOG)
        .map((category) => ({
            ...category,
            actions: category.actions.filter((action) =>
                action.tools.every((tool) => enabled.has(tool))
            )
        }))
        .filter((category) => category.actions.length > 0);
}
