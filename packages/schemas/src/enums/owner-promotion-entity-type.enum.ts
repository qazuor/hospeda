import { VerticalEnum } from './vertical.enum.js';

/**
 * Owner promotion entity type enum (HOS-2270).
 *
 * Names the kind of listing an owner promotion hangs from. Together with
 * `entityId` it replaces the legacy single accommodation column, which could only
 * ever point at an accommodation.
 *
 * - `accommodation` + `entityId`: promotion of that accommodation.
 * - `accommodation` + null `entityId`: promotion of ALL the owner's
 *   accommodations (D-4 of SPEC-285, unchanged behaviour).
 * - `venue`: promotion of that venue; `entityId` is mandatory (there is no
 *   "all venues of the owner" promotion).
 * - `experience`: promotion of that experience; `entityId` is mandatory too (HOS-2705).
 *
 * Values are lowercase on purpose: they mirror the `owner_promotion_entity_type_enum`
 * Postgres enum, which is unrelated to the uppercase `EntityTypeEnum` used by the
 * tag and QR tables.
 */
export enum OwnerPromotionEntityTypeEnum {
    /** The promotion hangs from an accommodation (or from all of the owner's). */
    ACCOMMODATION = 'accommodation',
    /** The promotion hangs from one venue. */
    VENUE = 'venue',
    /** The promotion hangs from one experience (HOS-2705). */
    EXPERIENCE = 'experience'
}

/**
 * Where the owner manages the promotions of a vertical (HOS-2925).
 *
 * - `account_page`: one account-level page (`page`, a portal page key) covers every
 *   listing of the vertical. A new vertical with an account page declares its own.
 * - `editor_section`: the promotions section of the listing editor, identified
 *   by `sectionId`.
 *
 * Plain data on purpose: this package knows nothing about portal URLs. The
 * assistant turns it into a destination with `@repo/portal-routes`.
 */
export type OwnerPromotionManageTarget =
    | {
          readonly kind: 'account_page';
          /** Key of the account page in the portal route catalog (`PORTAL_PAGE_LABELS`). */
          readonly page: string;
      }
    | { readonly kind: 'editor_section'; readonly sectionId: string };

/** What the assistant needs to know about one promotion-bearing vertical. */
export interface OwnerPromotionScope {
    /** The vertical whose listings the promotions hang from. */
    readonly vertical: VerticalEnum;
    /**
     * `true` when the vertical admits a promotion with a null `entityId`, that is
     * "all the owner's listings of this vertical". Only accommodation does.
     */
    readonly ownerWide: boolean;
    /** Where the owner manages these promotions. */
    readonly manage: OwnerPromotionManageTarget;
}

/**
 * The single registry of the verticals that have owner promotions (HOS-2925).
 *
 * `satisfies Record<OwnerPromotionEntityTypeEnum, ...>` makes it exhaustive: a
 * new enum value without its row stops the typecheck. Everything the
 * `list_promotions` assistant tool varies per vertical comes from here, so a
 * future vertical needs an enum value, model support and ONE row, and nothing
 * in the tool.
 */
export const OWNER_PROMOTION_SCOPES = {
    [OwnerPromotionEntityTypeEnum.ACCOMMODATION]: {
        vertical: VerticalEnum.ACCOMMODATION,
        ownerWide: true,
        manage: { kind: 'account_page', page: 'promotions' }
    },
    [OwnerPromotionEntityTypeEnum.VENUE]: {
        vertical: VerticalEnum.VENUE,
        ownerWide: false,
        manage: { kind: 'editor_section', sectionId: 'promotions' }
    },
    [OwnerPromotionEntityTypeEnum.EXPERIENCE]: {
        vertical: VerticalEnum.EXPERIENCE,
        ownerWide: false,
        manage: { kind: 'editor_section', sectionId: 'promotions' }
    }
} as const satisfies Record<OwnerPromotionEntityTypeEnum, OwnerPromotionScope>;
