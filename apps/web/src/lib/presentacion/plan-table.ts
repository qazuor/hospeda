/**
 * @file plan-table.ts
 * @description Rows and cell text for the plan tables of the vertical presentation pages.
 *
 * Every value comes from the public plan catalog, through the same `resolveCell` the public
 * comparison uses. The tables used to carry typed-in figures and drifted from the plans (the
 * AI chat was printed as Premium-only while all three plans had a quota). A row here names a
 * catalog key and a Spanish label, never a figure or a plan.
 */

import { EntitlementKeyEnum, LimitKeyEnum } from '@repo/schemas';
import {
    type PlanCellSource,
    type RowCellDef,
    resolveCell
} from '@/components/billing/plan-comparison-rows';

/** The verticals whose presentation page shows plans. */
export type PresentationVertical = 'accommodation' | 'venue' | 'experience';

/** One row of a presentation plan table. */
export interface PresentationPlanRow {
    readonly label: string;
    /** What the catalog says about the row; `included` is for what no plan ever gates. */
    readonly cell: RowCellDef | { readonly kind: 'included' };
    /** Granted by the catalog but not built yet: a granting plan reads «próximamente». */
    readonly upcoming?: boolean;
}

/** One rendered cell. */
export interface PresentationCell {
    readonly text: string;
    /** Whether the cell is a figure (rendered in the monospaced style). */
    readonly figure: boolean;
}

const limit = (label: string, key: LimitKeyEnum, addonOffered = false): PresentationPlanRow => ({
    label,
    cell: { kind: 'limit', key, addonOffered }
});

const feature = (
    label: string,
    key: EntitlementKeyEnum,
    addonOffered = false
): PresentationPlanRow => ({ label, cell: { kind: 'entitlement', key, addonOffered } });

const included = (label: string): PresentationPlanRow => ({ label, cell: { kind: 'included' } });

/** The limit that says how many listings a plan publishes, per vertical. */
export const PUBLISHED_LISTINGS_LIMIT: Readonly<Record<PresentationVertical, LimitKeyEnum>> = {
    accommodation: LimitKeyEnum.MAX_ACCOMMODATIONS,
    venue: LimitKeyEnum.MAX_VENUES,
    experience: LimitKeyEnum.MAX_EXPERIENCES
};

/** The rows of each presentation, in display order. */
export const PRESENTATION_PLAN_ROWS: Readonly<
    Record<PresentationVertical, readonly PresentationPlanRow[]>
> = {
    accommodation: [
        limit('Alojamientos publicados', PUBLISHED_LISTINGS_LIMIT.accommodation),
        limit('Fotos por alojamiento', LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION),
        limit('Promociones activas', LimitKeyEnum.MAX_ACTIVE_PROMOTIONS),
        feature('Aparecer destacado', EntitlementKeyEnum.FEATURED_LISTING, true),
        feature(
            'Calendario conectado con Airbnb, Booking y Google',
            EntitlementKeyEnum.CAN_SYNC_EXTERNAL_CALENDAR
        ),
        feature('Descripción con formato', EntitlementKeyEnum.CAN_USE_RICH_DESCRIPTION),
        feature(
            'Enlace a videos de YouTube, Vimeo o Dailymotion',
            EntitlementKeyEnum.CAN_EMBED_VIDEO
        ),
        feature(
            'Estadísticas avanzadas: contactos y guardados',
            EntitlementKeyEnum.VIEW_ADVANCED_STATS,
            true
        ),
        feature('Insignia de verificado', EntitlementKeyEnum.HAS_VERIFICATION_BADGE),
        limit(
            'Mejoras de texto con inteligencia artificial, por mes calendario',
            LimitKeyEnum.MAX_AI_TEXT_IMPROVE_PER_MONTH
        ),
        limit(
            'Consultas al chat con inteligencia artificial de tu ficha, por mes calendario',
            LimitKeyEnum.MAX_AI_CHAT_PER_MONTH
        ),
        limit(
            'Traducciones automáticas, por mes calendario',
            LimitKeyEnum.MAX_AI_TRANSLATE_PER_MONTH
        ),
        {
            ...feature('Atención prioritaria', EntitlementKeyEnum.PRIORITY_SUPPORT),
            upcoming: true
        },
        {
            ...feature('Tu identidad visual en la ficha', EntitlementKeyEnum.CUSTOM_BRANDING),
            upcoming: true
        }
    ],
    venue: [
        limit('Locales publicados', PUBLISHED_LISTINGS_LIMIT.venue),
        limit('Fotos por local', LimitKeyEnum.MAX_PHOTOS_PER_VENUE),
        included('Rubros: Gastronomía, Noche o los dos'),
        included('La sección «De noche»: entrada, edad y dress code'),
        limit('Promociones activas', LimitKeyEnum.MAX_ACTIVE_PROMOTIONS),
        limit(
            'La agenda de tu local: eventos activos a la vez',
            LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS
        ),
        feature(
            'La carta: cargada en serio, en foto, en PDF o con el enlace a la tuya',
            EntitlementKeyEnum.MANAGE_VENUE_MENU
        ),
        feature(
            'El menú del día, que se vence solo',
            EntitlementKeyEnum.MANAGE_VENUE_DAILY_SPECIAL
        ),
        feature('Una foto por cada ítem de la carta', EntitlementKeyEnum.MENU_ITEM_PHOTOS),
        feature(
            'La carta en inglés y en portugués',
            EntitlementKeyEnum.MULTILINGUAL_VENUE_MENU,
            true
        ),
        feature('Tu ficha en PDF con QR, para imprimir', EntitlementKeyEnum.DOWNLOAD_LISTING_PDF),
        feature(
            'El QR de la mesa, con el panel de escaneos',
            EntitlementKeyEnum.MENU_QR_SCAN_METRICS
        ),
        limit('Lista de invitados: lugares por evento', LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE),
        feature('Pedidos de reserva de mesa o VIP', EntitlementKeyEnum.VENUE_RESERVATIONS),
        feature(
            'Estadísticas avanzadas: contactos y guardados',
            EntitlementKeyEnum.VIEW_ADVANCED_STATS,
            true
        ),
        limit(
            'Consultas al chat con inteligencia artificial de tu ficha, por mes calendario',
            LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH
        )
    ],
    experience: [
        limit('Experiencias publicadas', PUBLISHED_LISTINGS_LIMIT.experience),
        limit('Fotos por experiencia', LimitKeyEnum.MAX_PHOTOS_PER_EXPERIENCE),
        limit('Promociones activas', LimitKeyEnum.MAX_ACTIVE_PROMOTIONS),
        included('Punto de encuentro con mapa'),
        feature('Salidas programadas', EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES, true),
        feature('Indicaciones de cómo llegar', EntitlementKeyEnum.MANAGE_EXPERIENCE_DIRECTIONS),
        feature(
            'Certificado para quien hizo la salida',
            EntitlementKeyEnum.ISSUE_EXPERIENCE_CERTIFICATE,
            true
        ),
        feature('Tu ficha en PDF con QR, para imprimir', EntitlementKeyEnum.DOWNLOAD_LISTING_PDF),
        feature(
            'Estadísticas avanzadas: contactos y guardados',
            EntitlementKeyEnum.VIEW_ADVANCED_STATS,
            true
        ),
        limit(
            'Consultas al chat con inteligencia artificial de tu ficha, por mes calendario',
            LimitKeyEnum.MAX_AI_CHAT_EXPERIENCE_PER_MONTH
        )
    ]
};

/**
 * Resolve the text of one cell.
 *
 * @param params.row - The table row.
 * @param params.plan - The plan rendered in this column.
 * @returns The text and whether it is a figure.
 */
export function resolvePresentationCell({
    row,
    plan
}: {
    readonly row: PresentationPlanRow;
    readonly plan: PlanCellSource;
}): PresentationCell {
    if (row.cell.kind === 'included') return { text: 'sí', figure: false };
    const value = resolveCell({ cell: row.cell, plan });
    if (value === 'no') return { text: '—', figure: false };
    if (row.upcoming) return { text: 'próximamente', figure: false };
    if (value === 'yes') return { text: 'sí', figure: false };
    if (value === 'addon') return { text: 'complemento', figure: false };
    if (value === 'unlimited') return { text: 'sin tope', figure: true };
    return { text: String(value), figure: true };
}

/**
 * How many listings the plans publish, as prose («1, 5 o 10»).
 *
 * @param params.plans - The sellable plans, in display order.
 * @param params.vertical - The presentation's vertical.
 * @returns The joined figures, or `null` when the catalog could not be read.
 */
export function publishedListingsText({
    plans,
    vertical
}: {
    readonly plans: readonly PlanCellSource[];
    readonly vertical: PresentationVertical;
}): string | null {
    const row = limit('', PUBLISHED_LISTINGS_LIMIT[vertical]);
    const figures = plans.map((plan) => resolvePresentationCell({ row, plan }).text);
    if (figures.length === 0 || figures.includes('—')) return null;
    if (figures.length === 1) return figures[0] ?? null;
    return `${figures.slice(0, -1).join(', ')} o ${figures.at(-1)}`;
}
