/**
 * @file restriction-catalog.ts
 * @description The catalog of what the assistant cannot do from the chat and why
 * (HOS-2922, spec §6.2): one entry per restriction, with the kind of restriction,
 * the approved Spanish reason and the panel destination per vertical.
 *
 * DATA plus types only, with `import type`, like `@repo/portal-routes`: the
 * guard and the tests load it directly, and it must not drag the API runtime in.
 *
 * - **No URLs.** An entry names a destination; `resolve-restriction.ts` turns it
 *   into a portal destination and `buildPortalUrl` into a URL, so the model never
 *   assembles a link by hand (G-3).
 * - **Typed against the editor.** `section` is typed against
 *   `EDITOR_SECTION_SLUGS[V]`: a section the vertical does not have does not
 *   compile (AC-2).
 * - **Reasons are approved text.** `reason` is the owner-approved Spanish text
 *   and never carries a link. The entries marked "proposed" in the spec (S-3,
 *   S-4, S-9) are reviewed in the PR.
 * - **Entries expire.** When the capability they stand for ships, the entry is
 *   deleted (`reply_review` went away with the `reply_review` tool, HOS-2926;
 *   `read_promotions` went with `list_promotions`, HOS-2925).
 */

import type { EDITOR_SECTION_SLUGS } from '@repo/portal-routes';
import type { ListingVertical } from '@repo/schemas';

/** Every restriction id the assistant can explain, one phrase each in the tool description. */
export const RESTRICTION_IDS = [
    'rename_listing',
    'change_photos',
    'payments_and_plan',
    'edit_calendar',
    'edit_promotion',
    'change_location',
    'delete_listing',
    'edit_translations',
    'account_security',
    'edit_listing_price'
] as const;

/** One of {@link RESTRICTION_IDS}. */
export type RestrictionId = (typeof RESTRICTION_IDS)[number];

/** How a restriction came to be. */
export const RESTRICTION_KINDS = [
    /** Out of the chat for good: a Hospeda decision. */
    'always_off_chat',
    /** Out of the chat for now: a Hospeda decision. */
    'off_chat_for_now',
    /** The capability is missing and an issue adds it: NOT a Hospeda decision. */
    'not_yet_available'
] as const;

/** One of {@link RESTRICTION_KINDS}. */
export type RestrictionKind = (typeof RESTRICTION_KINDS)[number];

/** An editor section of vertical `V`; a section the vertical lacks does not type-check. */
export type RestrictionSection<V extends ListingVertical> = keyof (typeof EDITOR_SECTION_SLUGS)[V] &
    string;

/** Account pages (no vertical, no listing id) a restriction can point at. */
export type RestrictionPage = 'receivedReviews' | 'promotions' | 'accountChangePassword';

/** A destination that holds for every vertical. */
export type RestrictionGlobalTarget =
    | { readonly kind: 'page'; readonly page: RestrictionPage }
    /** The user's subscription; the vertical's plans when there is none (S-7). */
    | { readonly kind: 'subscription' };

/** A destination of one vertical `V`. */
export type RestrictionVerticalTarget<V extends ListingVertical> =
    | { readonly kind: 'editorSection'; readonly section: RestrictionSection<V> }
    | { readonly kind: 'ownerListings' }
    | RestrictionGlobalTarget;

/** A destination of any vertical (the union over the verticals, not `RestrictionVerticalTarget<ListingVertical>`). */
export type AnyRestrictionVerticalTarget = {
    readonly [V in ListingVertical]: RestrictionVerticalTarget<V>;
}[ListingVertical];

/** Where the entry points: one target for every vertical, or one per vertical. */
export type RestrictionDestination =
    | { readonly scope: 'all'; readonly target: RestrictionGlobalTarget }
    | {
          readonly scope: 'perVertical';
          /** A vertical left out has no section for this: it falls back to its listing list. */
          readonly byVertical: {
              readonly [V in ListingVertical]?: RestrictionVerticalTarget<V>;
          };
      };

/**
 * An alternative the assistant CAN do from the chat, offered next to a refusal.
 * It is a separate structured field, not a sentence inside `reason`: the model
 * paraphrases a long `reason` and drops its last sentence (HOS-2992).
 */
export interface RestrictionOffer {
    /** The registered tool that performs the alternative. */
    readonly tool: string;
    /** Approved Spanish question that proposes it to the owner. */
    readonly text: string;
}

/** One restriction. */
export interface RestrictionEntry {
    /** The id the model asks for. */
    readonly id: RestrictionId;
    /** Why it is restricted. */
    readonly kind: RestrictionKind;
    /** Approved Spanish text, used verbatim as the reason. Never a link. */
    readonly reason: string;
    /** What the assistant can do instead, when there is something. */
    readonly offer?: RestrictionOffer;
    /** Where the owner does it. */
    readonly destination: RestrictionDestination;
}

/**
 * Whether Hospeda decided the restriction (`false` for a capability that is
 * merely missing, which must not be presented as a decision, G-6).
 *
 * @param args.kind - The entry's kind
 * @returns `true` unless the capability is not available yet
 */
export function isDecidedByHospeda({ kind }: { readonly kind: RestrictionKind }): boolean {
    return kind !== 'not_yet_available';
}

/** Editor section `datos`/`fotos`/... shared by the three verticals, per section id. */
const everyVertical = {
    basicInfo: {
        accommodation: { kind: 'editorSection', section: 'basicInfo' },
        venue: { kind: 'editorSection', section: 'basicInfo' },
        experience: { kind: 'editorSection', section: 'basicInfo' }
    },
    translations: {
        accommodation: { kind: 'editorSection', section: 'translations' },
        venue: { kind: 'editorSection', section: 'translations' },
        experience: { kind: 'editorSection', section: 'translations' }
    },
    ownerListings: {
        accommodation: { kind: 'ownerListings' },
        venue: { kind: 'ownerListings' },
        experience: { kind: 'ownerListings' }
    }
} as const satisfies Readonly<Record<string, RestrictionDestinationByVertical>>;

/** The `byVertical` shape of a per-vertical destination. */
type RestrictionDestinationByVertical = Extract<
    RestrictionDestination,
    { readonly scope: 'perVertical' }
>['byVertical'];

/**
 * The restrictions, keyed by id. The `satisfies` is what makes AC-2 hold: an
 * entry whose section the vertical does not have fails `pnpm typecheck`.
 */
export const RESTRICTION_CATALOG = {
    rename_listing: {
        id: 'rename_listing',
        kind: 'always_off_chat',
        reason: 'El nombre es cómo te encuentran tus clientes y Google; para evitar cambios por error, se cambia desde el panel.',
        destination: { scope: 'perVertical', byVertical: everyVertical.basicInfo }
    },
    change_photos: {
        id: 'change_photos',
        kind: 'off_chat_for_now',
        reason: 'Las fotos pasan por una revisión antes de publicarse y se ordenan mejor desde el panel.',
        destination: {
            scope: 'perVertical',
            byVertical: {
                accommodation: { kind: 'editorSection', section: 'photos' },
                venue: { kind: 'editorSection', section: 'media' },
                experience: { kind: 'editorSection', section: 'media' }
            }
        }
    },
    payments_and_plan: {
        id: 'payments_and_plan',
        kind: 'always_off_chat',
        reason: 'Por seguridad, ningún pago, cambio de plan ni baja se hace por chat; lo hacés vos desde tu cuenta, donde ves el precio y confirmás.',
        destination: { scope: 'all', target: { kind: 'subscription' } }
    },
    edit_calendar: {
        id: 'edit_calendar',
        kind: 'off_chat_for_now',
        reason: 'El calendario tiene muchas fechas y es fácil equivocarse por chat; se edita desde el panel, donde ves el mes completo.',
        destination: {
            scope: 'perVertical',
            byVertical: {
                accommodation: { kind: 'editorSection', section: 'calendar' },
                venue: { kind: 'editorSection', section: 'openingHours' },
                experience: { kind: 'editorSection', section: 'openingHours' }
            }
        }
    },
    edit_promotion: {
        id: 'edit_promotion',
        kind: 'off_chat_for_now',
        reason: 'Las promociones tienen fechas, condiciones y descuentos que conviene ver juntos; se arman desde el panel.',
        destination: {
            scope: 'perVertical',
            byVertical: {
                accommodation: { kind: 'page', page: 'promotions' },
                venue: { kind: 'editorSection', section: 'promotions' },
                experience: { kind: 'editorSection', section: 'promotions' }
            }
        }
    },
    change_location: {
        id: 'change_location',
        kind: 'always_off_chat',
        reason: 'La ubicación define dónde aparecés en el mapa y en las búsquedas por zona; se ajusta desde el panel, donde ves el pin en el mapa.',
        destination: {
            scope: 'perVertical',
            byVertical: {
                accommodation: { kind: 'editorSection', section: 'location' },
                venue: { kind: 'editorSection', section: 'location' },
                experience: { kind: 'editorSection', section: 'meetingPoint' }
            }
        }
    },
    delete_listing: {
        id: 'delete_listing',
        kind: 'always_off_chat',
        reason: 'Borrar o archivar una ficha no se puede deshacer fácilmente; para eso entrá al panel. Si solo querés pausarla, te la despublico desde acá.',
        offer: {
            tool: 'set_listing_publication',
            text: '¿Querés que te despublique la ficha para pausarla? Lo hago desde acá.'
        },
        destination: { scope: 'perVertical', byVertical: everyVertical.ownerListings }
    },
    edit_translations: {
        id: 'edit_translations',
        kind: 'off_chat_for_now',
        reason: 'Las traducciones se revisan mejor viendo el texto original al lado; se editan desde el panel.',
        destination: { scope: 'perVertical', byVertical: everyVertical.translations }
    },
    account_security: {
        id: 'account_security',
        kind: 'always_off_chat',
        reason: 'Por la seguridad de tu cuenta, el email y la contraseña solo se cambian desde la web, con tu sesión iniciada.',
        destination: { scope: 'all', target: { kind: 'page', page: 'accountChangePassword' } }
    },
    edit_listing_price: {
        id: 'edit_listing_price',
        kind: 'off_chat_for_now',
        reason: 'El precio de un alojamiento o una experiencia tiene varias partes que conviene ver juntas; se carga desde el panel.',
        destination: {
            scope: 'perVertical',
            byVertical: {
                accommodation: { kind: 'editorSection', section: 'capacityPricing' },
                experience: { kind: 'editorSection', section: 'price' }
            }
        }
    }
} as const satisfies { readonly [K in RestrictionId]: RestrictionEntry & { readonly id: K } };
