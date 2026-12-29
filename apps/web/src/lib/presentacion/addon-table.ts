/**
 * @file addon-table.ts
 * @description The add-ons each vertical presentation offers.
 *
 * A row is shown only while the public plan catalog reports its key as sold through a live,
 * priced add-on, so a page never offers one that was retired and never lists as «coming» one
 * that is already for sale. Amounts come from the catalog too. No price is printed.
 */

import { EntitlementKeyEnum, LimitKeyEnum } from '@repo/schemas';
import type { PlanCellSource } from '@/components/billing/plan-comparison-rows';
import type { PresentationVertical } from './plan-table';

/** One add-on row, ready to render. */
export interface PresentationAddon {
    readonly name: string;
    readonly gives: string;
    readonly billing: 'Por mes' | 'Por única vez';
}

interface AddonRow {
    readonly key: EntitlementKeyEnum | LimitKeyEnum;
    readonly name: string;
    /** What it gives; a limit row receives its amount («5» or «Desde 20»). */
    readonly gives: (amount: string) => string;
    readonly billing: PresentationAddon['billing'];
}

const MONTHLY = 'Por mes';
const ONCE = 'Por única vez';

const SOLO_VIP: AddonRow = {
    key: EntitlementKeyEnum.VIP_ONLY_PROMOTIONS,
    name: 'Promociones «Solo VIP»',
    gives: () => 'Publicás promociones que sólo ven los turistas VIP.',
    billing: MONTHLY
};

const WHATSAPP: AddonRow = {
    key: EntitlementKeyEnum.WHATSAPP_ASSISTANT_ACCESS,
    name: 'Asistente por WhatsApp',
    gives: () => 'Consultás y manejás tus publicaciones escribiéndole a Hospeda por WhatsApp.',
    billing: MONTHLY
};

const ownVideo = (key: EntitlementKeyEnum, listing: string): AddonRow => ({
    key,
    name: 'Video propio',
    gives: () => `Subís un video tuyo a ${listing}, además de los enlaces.`,
    billing: MONTHLY
});

const advancedStats = (each: string): AddonRow => ({
    key: EntitlementKeyEnum.VIEW_ADVANCED_STATS,
    name: 'Estadísticas avanzadas',
    gives: () =>
        `Cuántas veces tocaron tus canales de contacto y cuántas personas guardaron ${each}.`,
    billing: MONTHLY
});

const ADDON_ROWS: Readonly<Record<PresentationVertical, readonly AddonRow[]>> = {
    accommodation: [
        {
            key: EntitlementKeyEnum.FEATURED_LISTING,
            name: 'Destacar tu alojamiento por 7 o 30 días',
            gives: () =>
                'Tu alojamiento aparece destacado en los resultados durante 7 o 30 días. Útil para un fin de semana largo o el arranque de temporada.',
            billing: ONCE
        },
        {
            key: LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION,
            name: 'Más fotos',
            gives: (amount) =>
                `${amount} fotos más en cada uno de tus alojamientos, además de las de tu plan.`,
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_ACCOMMODATIONS,
            name: 'Más alojamientos',
            gives: (amount) => `${amount} más por encima del tope de tu plan.`,
            billing: MONTHLY
        },
        ownVideo(EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO, 'tu alojamiento'),
        advancedStats('cada uno de tus alojamientos'),
        SOLO_VIP,
        WHATSAPP
    ],
    venue: [
        {
            key: EntitlementKeyEnum.FEATURED_LISTING,
            name: 'Destacar tu local por 7 o 30 días',
            gives: () => 'Tu local aparece destacado en los resultados durante 7 o 30 días.',
            billing: ONCE
        },
        {
            key: EntitlementKeyEnum.FEATURED_EVENT,
            name: 'Destacar un evento',
            gives: () => 'Un evento de tu agenda aparece destacado en la página de tu local.',
            billing: ONCE
        },
        {
            key: LimitKeyEnum.MAX_PHOTOS_PER_VENUE,
            name: 'Más fotos',
            gives: (amount) =>
                `${amount} fotos más en cada uno de tus locales, además de las de tu plan.`,
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_VENUES,
            name: 'Más locales',
            gives: (amount) => `${amount} más por encima del tope de tu plan.`,
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_VENUE_ACTIVE_EVENTS,
            name: 'Más eventos en tu agenda',
            gives: (amount) => `${amount} eventos activos más en cada local.`,
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_ACTIVE_PROMOTIONS,
            name: 'Más promociones',
            gives: (amount) => `${amount} promociones activas más.`,
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE,
            name: 'Más lugares en tu lista de invitados',
            gives: (amount) =>
                `${amount} lugares más por evento, si tu plan incluye lista de invitados.`,
            billing: MONTHLY
        },
        {
            key: EntitlementKeyEnum.MULTILINGUAL_VENUE_MENU,
            name: 'La carta en inglés y en portugués',
            gives: () => 'Tu carta en los dos idiomas. Es para locales que ya tienen carta.',
            billing: MONTHLY
        },
        ownVideo(EntitlementKeyEnum.CAN_UPLOAD_VENUE_VIDEO, 'tu local'),
        advancedStats('cada uno de tus locales'),
        SOLO_VIP,
        WHATSAPP
    ],
    experience: [
        {
            key: EntitlementKeyEnum.FEATURED_LISTING,
            name: 'Destacar tu experiencia por 7 o 30 días',
            gives: () => 'Tu experiencia aparece destacada en los resultados durante 7 o 30 días.',
            billing: ONCE
        },
        {
            key: LimitKeyEnum.MAX_PHOTOS_PER_EXPERIENCE,
            name: 'Más fotos',
            gives: (amount) =>
                `${amount} fotos más en cada una de tus experiencias, además de las de tu plan.`,
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_EXPERIENCES,
            name: 'Más experiencias',
            gives: (amount) => `${amount} más por encima del tope de tu plan.`,
            billing: MONTHLY
        },
        {
            key: EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES,
            name: 'Salidas programadas',
            gives: () => 'Publicás la fecha y la hora de tus próximas salidas.',
            billing: MONTHLY
        },
        {
            key: LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES,
            name: 'Más salidas programadas',
            gives: (amount) => `${amount} salidas futuras más por encima del tope de tu plan.`,
            billing: MONTHLY
        },
        {
            key: EntitlementKeyEnum.ISSUE_EXPERIENCE_CERTIFICATE,
            name: 'Certificado para quien hizo la salida',
            gives: () => 'Un certificado en PDF, con el nombre de la persona y un QR a tu página.',
            billing: MONTHLY
        },
        ownVideo(EntitlementKeyEnum.CAN_UPLOAD_EXPERIENCE_VIDEO, 'tu experiencia'),
        advancedStats('cada una de tus experiencias'),
        SOLO_VIP,
        WHATSAPP
    ]
};

/**
 * The add-ons on sale for a vertical, in display order.
 *
 * @param params.vertical - The presentation's vertical.
 * @param params.plans - The sellable plans; each carries the vertical's add-on keys.
 * @returns The rows the catalog backs; empty when the catalog could not be read.
 */
export function resolvePresentationAddons({
    vertical,
    plans
}: {
    readonly vertical: PresentationVertical;
    readonly plans: readonly PlanCellSource[];
}): readonly PresentationAddon[] {
    const source = plans[0];
    if (!source) return [];
    return ADDON_ROWS[vertical].flatMap(({ key, name, gives, billing }) => {
        if (source.addonEntitlements?.includes(key)) return [{ name, gives: gives(''), billing }];
        const amount = source.addonLimits?.includes(key)
            ? source.addonLimitIncrements?.[key]
            : undefined;
        if (!amount) return [];
        const several = source.addonLimitsWithSeveralIncrements?.includes(key) === true;
        return [{ name, gives: gives(several ? `Desde ${amount}` : String(amount)), billing }];
    });
}
