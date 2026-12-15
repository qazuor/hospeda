import { z } from 'zod';

/** Verticals that accept guest inquiries. */
export const ConversationVerticalSchema = z.enum(['accommodation', 'venue', 'experience']);
export type ConversationVertical = z.infer<typeof ConversationVerticalSchema>;

/** The three FK fields, also accepted by the initiation endpoints. */
export const ConversationListingFields = {
    accommodationId: z.string().uuid().nullish(),
    venueId: z.string().uuid().nullish(),
    experienceId: z.string().uuid().nullish()
};

type ListingFields = { readonly [K in keyof typeof ConversationListingFields]?: string | null };

/** Maps each vertical to its own FK, avoiding collisions between listing IDs. */
export const CONVERSATION_LISTING_KEYS = {
    accommodation: 'accommodationId',
    venue: 'venueId',
    experience: 'experienceId'
} as const satisfies Record<ConversationVertical, keyof ListingFields>;

/** Resolves a valid listing reference from request fields or stored columns. */
export function conversationListingRef(fields: ListingFields) {
    const matches = ConversationVerticalSchema.options.flatMap((vertical) => {
        const id = fields[CONVERSATION_LISTING_KEYS[vertical]];
        return id ? [{ vertical, id }] : [];
    });
    return matches.length === 1 ? matches[0] : undefined;
}

/** Shared request validation for the persistent exactly-one invariant. */
export const ConversationListingReferenceSchema = z
    .object(ConversationListingFields)
    .refine((fields) => conversationListingRef(fields) !== undefined, {
        message: 'Exactly one listing ID is required'
    });

/** Safe display metadata used by the owner, guest and staff inboxes. */
export const ConversationListingDisplaySchema = z.object({
    vertical: ConversationVerticalSchema,
    id: z.string().uuid(),
    name: z.string(),
    slug: z.string()
});
export type ConversationListingDisplay = z.infer<typeof ConversationListingDisplaySchema>;
