/**
 * @file public-destination-floor.ts
 * @description Test fixture for the contract of `GET /api/v1/public/destinations`
 * (HOS-3154): the API serves a destination only when it clears the public read
 * floor (APPROVED moderation, PUBLIC visibility, ACTIVE lifecycle) and is not
 * soft-deleted. The floor itself lives in the API
 * (`DestinationService._executeSearch`, covered by
 * `apps/api/test/integration/destination/list-public-floor.test.ts`); the web
 * cannot apply it because the public response exposes only `visibility`.
 *
 * Web tests keep a hidden destination IN their fixture, with its hidden state,
 * and serve the fixture through {@link servePublicDestinations}. Paired with a
 * control that serves the same fixture unfloored, the test proves a page is left
 * out because of the floor and not because the row was never there.
 */
import { LifecycleStatusEnum, ModerationStatusEnum, VisibilityEnum } from '@repo/schemas';

/** The state columns the public read floor reads. */
export interface DestinationStateColumns {
    readonly moderationState?: string;
    readonly visibility?: string;
    readonly lifecycleState?: string;
    readonly deletedAt?: string | null;
}

/** The state of a destination that clears the public read floor. */
export const PUBLIC_DESTINATION_STATE = {
    moderationState: ModerationStatusEnum.APPROVED,
    visibility: VisibilityEnum.PUBLIC,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    deletedAt: null
} as const;

/** One entry per way a destination can be hidden from the public. */
export const HIDDEN_DESTINATION_STATES = [
    { label: 'PENDING moderation', state: { moderationState: ModerationStatusEnum.PENDING } },
    { label: 'PRIVATE visibility', state: { visibility: VisibilityEnum.PRIVATE } },
    { label: 'DRAFT lifecycle', state: { lifecycleState: LifecycleStatusEnum.DRAFT } },
    { label: 'INACTIVE lifecycle', state: { lifecycleState: LifecycleStatusEnum.INACTIVE } },
    { label: 'soft-deleted', state: { deletedAt: '2026-12-01T00:00:00.000Z' } }
] as const satisfies ReadonlyArray<{ label: string; state: DestinationStateColumns }>;

/**
 * Serves a destination fixture the way the public list does: only rows that
 * clear the floor, without the state columns the public schema does not expose
 * (`visibility` stays, as in `DestinationPublicSchema`).
 *
 * @param params.rows - Destination fixture rows carrying their state columns.
 * @returns The rows the public endpoint would return.
 */
export function servePublicDestinations<T extends DestinationStateColumns>({
    rows
}: {
    readonly rows: readonly T[];
}): readonly Omit<T, 'moderationState' | 'lifecycleState' | 'deletedAt'>[] {
    return rows
        .filter(
            (row) =>
                row.moderationState === PUBLIC_DESTINATION_STATE.moderationState &&
                row.visibility === PUBLIC_DESTINATION_STATE.visibility &&
                row.lifecycleState === PUBLIC_DESTINATION_STATE.lifecycleState &&
                !row.deletedAt
        )
        .map(({ moderationState: _m, lifecycleState: _l, deletedAt: _d, ...served }) => served);
}
