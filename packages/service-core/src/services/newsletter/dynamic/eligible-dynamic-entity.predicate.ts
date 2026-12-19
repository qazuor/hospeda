import { events, partners, posts } from '@repo/db';
import type { DynamicBlockConfig } from '@repo/schemas';
import {
    NewsletterDynamicEntityTypeEnum as Entity,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    VisibilityEnum
} from '@repo/schemas';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { buildEventDateConditions } from '../../event/event.helpers.js';

/** Public read floor served by the post list and detail routes. */
export function publicPostPredicate() {
    return sql<boolean>`${and(
        isNull(posts.deletedAt),
        eq(posts.lifecycleState, LifecycleStatusEnum.ACTIVE),
        eq(posts.visibility, VisibilityEnum.PUBLIC),
        eq(posts.moderationState, ModerationStatusEnum.APPROVED)
    )}`;
}

/** Public read floor plus the block's optional related destination. */
export function eligiblePostPredicate(input: { readonly block: DynamicBlockConfig }) {
    return sql<boolean>`${and(
        publicPostPredicate(),
        input.block.params.destinationId
            ? eq(posts.relatedDestinationId, input.block.params.destinationId)
            : undefined
    )}`;
}

/** Public events are upcoming from the injected clock, never the system clock. */
export function publicEventPredicate(input: { readonly now: Date }) {
    return sql<boolean>`${and(
        isNull(events.deletedAt),
        eq(events.lifecycleState, LifecycleStatusEnum.ACTIVE),
        eq(events.visibility, VisibilityEnum.PUBLIC),
        eq(events.moderationState, ModerationStatusEnum.APPROVED),
        ...buildEventDateConditions({ startDateAfter: input.now })
    )}`;
}

/** Upcoming public events plus the block's optional destination. */
export function eligibleEventPredicate(input: {
    readonly block: DynamicBlockConfig;
    readonly now: Date;
}) {
    return sql<boolean>`${and(
        publicEventPredicate(input),
        input.block.params.destinationId
            ? eq(events.destinationId, input.block.params.destinationId)
            : undefined
    )}`;
}

/** Base presence predicate for a public partner page. */
export function publicPartnerPredicate() {
    return sql<boolean>`${and(
        isNull(partners.deletedAt),
        isNotNull(partners.ownerUserId),
        eq(partners.presenceModerated, false),
        isNull(partners.revokedAt)
    )}`;
}

/** Partner has no destination: supplying one deliberately yields no candidates. */
export function eligiblePartnerPredicate(input: { readonly block: DynamicBlockConfig }) {
    return sql<boolean>`${and(
        publicPartnerPredicate(),
        input.block.params.destinationId ? sql<boolean>`false` : undefined
    )}`;
}

/** Canonical predicate dispatcher shared by candidates and revalidation. */
export function eligibleDynamicEntityPredicate(input: {
    readonly block: DynamicBlockConfig;
    readonly now: Date;
}) {
    if (input.block.entityType === Entity.POST) return eligiblePostPredicate(input);
    if (input.block.entityType === Entity.EVENT) return eligibleEventPredicate(input);
    if (input.block.entityType === Entity.PARTNER) return eligiblePartnerPredicate(input);
    throw new Error(`Unsupported dynamic entity type: ${input.block.entityType}`);
}
