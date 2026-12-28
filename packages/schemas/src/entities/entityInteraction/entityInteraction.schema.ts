import { z } from 'zod';
import { EntityInteractionKindEnum } from '../../enums/entity-interaction-kind.enum.js';
import { EntityInteractionKindEnumSchema } from '../../enums/entity-interaction-kind.schema.js';
import { EntityTypeEnum } from '../../enums/entity-type.enum.js';

/**
 * Entity types whose interactions the PUBLIC beacon can capture (HOS-2256,
 * widened to accommodations and experiences by HOS-2187).
 *
 * Distinct from `TRACKABLE_ENTITY_TYPES` (views): the table is generic by
 * `entity_type`. `HOST_TRADE` is deliberately not here: provider contact taps
 * come from the protected `POST /host-trades/{id}/contact-click` (HOS-920).
 */
export const TRACKABLE_INTERACTION_ENTITY_TYPES = [
    EntityTypeEnum.VENUE,
    EntityTypeEnum.ACCOMMODATION,
    EntityTypeEnum.EXPERIENCE
] as const;

/** Entity type of a capturable interaction. */
export type TrackableInteractionEntityType = (typeof TRACKABLE_INTERACTION_ENTITY_TYPES)[number];

/**
 * Every entity type that can own rows in `entity_interactions`: the public
 * beacon's listings plus the directory provider (HOS-920).
 */
export const STORED_INTERACTION_ENTITY_TYPES = [
    ...TRACKABLE_INTERACTION_ENTITY_TYPES,
    EntityTypeEnum.HOST_TRADE
] as const;

/** Entity type of a stored interaction row. */
export type StoredInteractionEntityType = (typeof STORED_INTERACTION_ENTITY_TYPES)[number];

/** Which interaction kinds each trackable entity type admits. */
export const INTERACTION_KINDS_BY_ENTITY_TYPE: Readonly<
    Record<TrackableInteractionEntityType, readonly EntityInteractionKindEnum[]>
> = {
    [EntityTypeEnum.VENUE]: [
        EntityInteractionKindEnum.PHONE_CLICK,
        EntityInteractionKindEnum.MAP_CLICK,
        EntityInteractionKindEnum.WEBSITE_CLICK,
        EntityInteractionKindEnum.INSTAGRAM_CLICK,
        EntityInteractionKindEnum.TICKET_CLICK,
        EntityInteractionKindEnum.WHATSAPP_CLICK,
        // HOS-2265: an impression of a venue event, emitted by the agenda section
        // of the public detail page. Not a contact tap; excluded from the
        // contact-click aggregates in the model.
        EntityInteractionKindEnum.EVENT_IMPRESSION
    ],
    // HOS-2187: the channels each public page really offers. Accommodations and
    // experiences have no Instagram/map/ticket counter, so the pairs are closed
    // per vertical. Both offer WhatsApp: experiences render the wa.me button for
    // signed-in viewers (HOS-2709) and an owner can set the number (HOS-2973).
    [EntityTypeEnum.ACCOMMODATION]: [
        EntityInteractionKindEnum.PHONE_CLICK,
        EntityInteractionKindEnum.WEBSITE_CLICK,
        EntityInteractionKindEnum.WHATSAPP_CLICK,
        // HOS-55: opening one unit group of a complex or hotel. Not a contact.
        EntityInteractionKindEnum.UNIT_GROUP_VIEW
    ],
    [EntityTypeEnum.EXPERIENCE]: [
        EntityInteractionKindEnum.PHONE_CLICK,
        EntityInteractionKindEnum.WEBSITE_CLICK,
        EntityInteractionKindEnum.WHATSAPP_CLICK
    ]
};

/**
 * Whether each interaction kind is a CONTACT attempt. A `Record` over the whole
 * enum on purpose: a new kind does not compile until somebody classifies it, so
 * it can never inflate the contact totals by default.
 */
const IS_CONTACT_INTERACTION_KIND: Readonly<Record<EntityInteractionKindEnum, boolean>> = {
    [EntityInteractionKindEnum.PHONE_CLICK]: true,
    [EntityInteractionKindEnum.MAP_CLICK]: true,
    [EntityInteractionKindEnum.WEBSITE_CLICK]: true,
    [EntityInteractionKindEnum.INSTAGRAM_CLICK]: true,
    [EntityInteractionKindEnum.TICKET_CLICK]: true,
    [EntityInteractionKindEnum.WHATSAPP_CLICK]: true,
    [EntityInteractionKindEnum.EVENT_IMPRESSION]: false,
    [EntityInteractionKindEnum.PROVIDER_CONTACT_CLICK]: true,
    [EntityInteractionKindEnum.UNIT_GROUP_VIEW]: false
};

/**
 * The kinds that count as a contact attempt. The ONLY list of its sort: every
 * total, daily series and public figure of contacts filters by it (HOS-4128).
 */
export const CONTACT_INTERACTION_KINDS: readonly EntityInteractionKindEnum[] = Object.values(
    EntityInteractionKindEnum
).filter((kind) => IS_CONTACT_INTERACTION_KIND[kind]);

/** Kinds that refer to one event of the listing and therefore REQUIRE an event id. */
export const EVENT_INTERACTION_KINDS: readonly EntityInteractionKindEnum[] = [
    EntityInteractionKindEnum.TICKET_CLICK,
    EntityInteractionKindEnum.EVENT_IMPRESSION
];

/**
 * Body of `POST /api/v1/public/interactions`.
 *
 * The client sends only what it cannot usefully lie about. `visitorHash` is
 * computed server-side and never accepted from the caller.
 *
 * Cross-field rules: `kind` must be valid for `entityType`; an event kind
 * (`TICKET_CLICK`, `EVENT_IMPRESSION`) requires an event reference; the rest
 * forbid one. `TICKET_CLICK` names ONE event with `eventId`; an
 * `EVENT_IMPRESSION` may instead name up to 30 events in one beacon with
 * `eventIds` (the agenda section emits one request per page, HOS-2265).
 * `eventId` and `eventIds` are mutually exclusive.
 *
 * `unitGroupId` (HOS-55) names the unit group of a complex or hotel: required by
 * `UNIT_GROUP_VIEW`, optional on an accommodation's `WHATSAPP_CLICK`, forbidden
 * in every other case.
 */
export const EntityInteractionCaptureBodySchema = z
    .object({
        entityType: z.enum(TRACKABLE_INTERACTION_ENTITY_TYPES, {
            message: 'zodError.entityInteraction.entityType.invalid'
        }),
        entityId: z
            .string({ message: 'zodError.entityInteraction.entityId.required' })
            .uuid({ message: 'zodError.entityInteraction.entityId.invalidUuid' }),
        kind: EntityInteractionKindEnumSchema,
        eventId: z
            .string({ message: 'zodError.entityInteraction.eventId.invalidUuid' })
            .uuid({ message: 'zodError.entityInteraction.eventId.invalidUuid' })
            .optional(),
        eventIds: z
            .array(
                z.string({ message: 'zodError.entityInteraction.eventId.invalidUuid' }).uuid({
                    message: 'zodError.entityInteraction.eventId.invalidUuid'
                })
            )
            .min(1, { message: 'zodError.entityInteraction.eventIds.min' })
            .max(30, { message: 'zodError.entityInteraction.eventIds.max' })
            .transform((ids) => [...new Set(ids)])
            .optional(),
        unitGroupId: z
            .string({ message: 'zodError.entityInteraction.unitGroupId.invalidUuid' })
            .uuid({ message: 'zodError.entityInteraction.unitGroupId.invalidUuid' })
            .optional()
    })
    .superRefine((value, ctx) => {
        const admittedKinds = INTERACTION_KINDS_BY_ENTITY_TYPE[value.entityType];
        if (!admittedKinds.includes(value.kind)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['kind'],
                message: 'zodError.entityInteraction.kind.notForEntityType'
            });
            return;
        }
        const hasUnitGroupId = value.unitGroupId !== undefined;
        if (value.kind === EntityInteractionKindEnum.UNIT_GROUP_VIEW && !hasUnitGroupId) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['unitGroupId'],
                message: 'zodError.entityInteraction.unitGroupId.required'
            });
        }
        const admitsUnitGroupId =
            value.entityType === EntityTypeEnum.ACCOMMODATION &&
            (value.kind === EntityInteractionKindEnum.UNIT_GROUP_VIEW ||
                value.kind === EntityInteractionKindEnum.WHATSAPP_CLICK);
        if (hasUnitGroupId && !admitsUnitGroupId) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['unitGroupId'],
                message: 'zodError.entityInteraction.unitGroupId.forbidden'
            });
        }
        const hasEventId = value.eventId !== undefined;
        const hasEventIds = value.eventIds !== undefined;
        if (hasEventId && hasEventIds) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['eventIds'],
                message: 'zodError.entityInteraction.eventIds.exclusiveWithEventId'
            });
            return;
        }
        if (hasEventIds && value.kind !== EntityInteractionKindEnum.EVENT_IMPRESSION) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['eventIds'],
                message: 'zodError.entityInteraction.eventIds.notForKind'
            });
            return;
        }
        const isEventKind = EVENT_INTERACTION_KINDS.includes(value.kind);
        if (isEventKind && value.kind === EntityInteractionKindEnum.EVENT_IMPRESSION) {
            if (!hasEventId && !hasEventIds) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['eventId'],
                    message: 'zodError.entityInteraction.eventId.required'
                });
            }
        } else if (isEventKind && !hasEventId) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['eventId'],
                message: 'zodError.entityInteraction.eventId.required'
            });
        }
        if (!isEventKind && hasEventId) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['eventId'],
                message: 'zodError.entityInteraction.eventId.forbidden'
            });
        }
    });

/** Inferred type of the interaction capture body. */
export type EntityInteractionCaptureBody = z.infer<typeof EntityInteractionCaptureBodySchema>;
