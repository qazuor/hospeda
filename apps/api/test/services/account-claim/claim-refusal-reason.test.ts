/**
 * HOS-3237: what the claim screen is told about a listing that was not published.
 */
import {
    NO_PLANS_AVAILABLE_MESSAGE,
    readPublishRequirementNames,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import { claimRefusalReason } from '../../../src/services/account-claim/claim-refusal-reason';

const { VALIDATION_ERROR, FORBIDDEN, LIMIT_REACHED, ALREADY_EXISTS } = ServiceErrorCode;

describe('claimRefusalReason', () => {
    it('names what an accommodation lacks', () => {
        const reason = 'PUBLISH_REQUIREMENTS_MISSING:capacity,mainImage';
        const error = new ServiceError(VALIDATION_ERROR, 'Cannot publish', undefined, reason);

        expect(claimRefusalReason(error)).toBe(reason);
    });

    it('names what a venue or an experience lacks, which only its message says', () => {
        const error = new ServiceError(
            VALIDATION_ERROR,
            'Listing incomplete: description, media.featuredImage'
        );

        expect(readPublishRequirementNames({ reason: claimRefusalReason(error) })).toEqual([
            'description',
            'media.featuredImage'
        ]);
    });

    it.each([
        [new ServiceError(FORBIDDEN, 'subscription_required'), 'SUBSCRIPTION_REQUIRED'],
        [new ServiceError(FORBIDDEN, NO_PLANS_AVAILABLE_MESSAGE), 'NO_PLANS_AVAILABLE'],
        [new ServiceError(FORBIDDEN, 'Forbidden'), 'FORBIDDEN'],
        [new ServiceError(LIMIT_REACHED, 'Listing limit reached'), 'LIMIT_REACHED'],
        [
            new ServiceError(ALREADY_EXISTS, 'Taken', undefined, 'DUPLICATE_LOCATION'),
            'DUPLICATE_LOCATION'
        ]
    ])('keeps any other refusal apart (%#)', (error, expected) => {
        expect(claimRefusalReason(error)).toBe(expected);
    });
});
