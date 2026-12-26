/**
 * HOS-3275: each refusal reason leaves the service with the code the API maps
 * to its HTTP status (spec section 12).
 */
import { COMMERCIAL_PROPOSAL_REASONS, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    assertNotErased,
    proposalError
} from '../../../src/services/commercial-proposal/commercial-proposal.errors';
import { ServiceError } from '../../../src/types';

const EXPECTED = [
    ['PROPOSAL_NOT_FOUND', ServiceErrorCode.NOT_FOUND],
    ['PROPOSAL_USER_NOT_FOUND', ServiceErrorCode.NOT_FOUND],
    ['PROPOSAL_DUPLICATE_VERTICAL', ServiceErrorCode.VALIDATION_ERROR],
    ['PROPOSAL_TEXT_NOT_PRINTABLE', ServiceErrorCode.VALIDATION_ERROR],
    ['PROPOSAL_PLAN_NOT_AVAILABLE', ServiceErrorCode.VALIDATION_ERROR],
    ['PROPOSAL_KEY_NOT_ALLOWED', ServiceErrorCode.VALIDATION_ERROR],
    ['PROPOSAL_COMPLEMENT_NOT_ALLOWED', ServiceErrorCode.VALIDATION_ERROR],
    ['PROPOSAL_PDF_TOO_LARGE', ServiceErrorCode.VALIDATION_ERROR],
    ['PROPOSAL_NO_DRAFT', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_DRAFT_CHANGED', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_DRAFT_EXISTS', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_NOT_ISSUED', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_EXPIRED', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_NOT_LATEST_VERSION', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_SEND_KEY_CONFLICT', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_OUTCOME_ALREADY_SET', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_NO_OUTCOME', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_NOT_ACCEPTED', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_ALREADY_CONVERTED', ServiceErrorCode.ALREADY_EXISTS],
    ['PROPOSAL_ERASED', ServiceErrorCode.ALREADY_EXISTS]
] as const;

describe('proposalError', () => {
    it('covers every reason of the schema', () => {
        expect(EXPECTED.map(([reason]) => reason).sort()).toEqual(
            Object.values(COMMERCIAL_PROPOSAL_REASONS).sort()
        );
    });

    it.each(EXPECTED)('%s leaves as %s', (reason, code) => {
        const error = proposalError({ reason });

        expect(error).toBeInstanceOf(ServiceError);
        expect(error.code).toBe(code);
        expect(error.reason).toBe(reason);
        expect(error.details).toBeUndefined();
    });

    it('carries the path of the failing field, and nothing else, in the details', () => {
        const error = proposalError({
            reason: 'PROPOSAL_COMPLEMENT_NOT_ALLOWED',
            path: 'lines.0.complements.1'
        });

        expect(error.details).toEqual({ path: 'lines.0.complements.1' });
    });
});

describe('assertNotErased', () => {
    it('lets a proposal that was not erased through', () => {
        expect(() => assertNotErased({ erasedAt: null })).not.toThrow();
    });

    it('refuses an erased proposal with PROPOSAL_ERASED', () => {
        expect(() => assertNotErased({ erasedAt: new Date('2026-01-01T00:00:00Z') })).toThrow(
            expect.objectContaining({
                code: ServiceErrorCode.ALREADY_EXISTS,
                reason: 'PROPOSAL_ERASED'
            })
        );
    });
});
