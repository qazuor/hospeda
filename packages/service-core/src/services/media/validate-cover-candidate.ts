import { type DrizzleClient, lockListingCover } from '@repo/db';
import { ModerationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

interface CoverCandidate {
    readonly deletedAt?: Date | null;
    readonly isCoverProposal?: boolean;
    readonly moderationState: string;
    readonly state: string;
}

/**
 * Whether a photo was approved. Without it, it can be nobody's cover: neither chosen nor shown.
 *
 * @param photo - The photo row
 */
export const isApprovedPhoto = ({
    moderationState
}: Pick<CoverCandidate, 'moderationState'>): boolean =>
    moderationState === ModerationStatusEnum.APPROVED;

/** Locks the listing before reading the candidate, using the transaction that promotes it. */
export async function validateCoverCandidate(input: {
    readonly tx: DrizzleClient;
    readonly listingId: string;
    readonly findOwnedPhoto: (tx: DrizzleClient) => Promise<CoverCandidate | null>;
    readonly notFoundMessage: string;
}): Promise<void> {
    await lockListingCover({ client: input.tx, listingId: input.listingId });
    const photo = await input.findOwnedPhoto(input.tx);
    // findById includes soft-deleted rows (HOS-803).
    if (!photo || photo.deletedAt) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, input.notFoundMessage);
    }
    if (photo.isCoverProposal) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Cover proposal requires moderation'
        );
    }
    if (photo.state === 'archived') {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Cannot feature an archived photo — restore it to visible first'
        );
    }
    if (!isApprovedPhoto(photo)) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Only approved photos can be featured'
        );
    }
}
