import type { NewsletterDynamicEntityTypeEnum } from '@repo/schemas';

/**
 * Entity ids already shown by an earlier block of the same campaign, keyed by
 * entity type so ids of different entity types can never collide (HOS-3209).
 */
export type BlockClaims = ReadonlySet<string>;

/** Build the claim key of one entity id. */
export function claimKey(input: {
    readonly entityType: NewsletterDynamicEntityTypeEnum;
    readonly id: string;
}): string {
    return `${input.entityType}:${input.id}`;
}

/** Ids of `entityType` that an earlier block already claimed. */
export function claimedIds(input: {
    readonly claims: BlockClaims;
    readonly entityType: NewsletterDynamicEntityTypeEnum;
}): readonly string[] {
    const prefix = `${input.entityType}:`;
    return [...input.claims]
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length));
}

/** Drop the ids an earlier block already claimed, preserving order. */
export function withoutClaimed(input: {
    readonly claims: BlockClaims;
    readonly entityType: NewsletterDynamicEntityTypeEnum;
    readonly ids: readonly string[];
}): readonly string[] {
    return input.ids.filter(
        (id) => !input.claims.has(claimKey({ entityType: input.entityType, id }))
    );
}

/** Return the claims extended with the ids a block just kept. */
export function addClaims(input: {
    readonly claims: BlockClaims;
    readonly entityType: NewsletterDynamicEntityTypeEnum;
    readonly ids: readonly string[];
}): BlockClaims {
    return new Set([
        ...input.claims,
        ...input.ids.map((id) => claimKey({ entityType: input.entityType, id }))
    ]);
}
