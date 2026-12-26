import { VerticalSchema } from '@repo/billing-verticals-contract';
import { createLogger } from '@repo/logger';
import type { VerticalValue } from '@repo/schemas';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports';

const logger = createLogger('agreement-coverage');

/** Publish one best-effort notice per changed vertical, only after the caller commits. */
export async function emitAgreementCoverageChanges(
    {
        userId,
        verticals
    }: {
        readonly userId: string;
        readonly verticals: readonly VerticalValue[];
    },
    coverageNotices: CoverageNotices = unwiredCoverageNotices
): Promise<void> {
    for (const vertical of new Set(verticals)) {
        try {
            await coverageNotices.emitCoverageChanged({
                userId,
                vertical: VerticalSchema.parse(vertical),
                sourceType: 'SUBSCRIPTION',
                change: 'CHANGED'
            });
        } catch (error) {
            logger.error({ userId, vertical, error }, 'Agreement coverage notice failed');
        }
    }
}
