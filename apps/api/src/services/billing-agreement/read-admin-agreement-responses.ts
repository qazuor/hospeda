import {
    agreementAdjustmentRequests,
    agreementModel,
    agreementResponseStates,
    type DrizzleClient,
    desc,
    inArray
} from '@repo/db';
import { classifyAgreementOfferBlockers } from '@repo/service-core';
import { readManualActivationBlockers } from '@repo/service-core/services/billing/agreement/agreement-response-window';

/** Two batched history reads, bounded messages and one current-version domain evaluation. */
export async function readAdminAgreementResponses(input: {
    readonly db: DrizzleClient;
    readonly versionIds: string[];
    readonly offeredVersionId?: string;
}) {
    const { db, versionIds, offeredVersionId } = input;
    const states = versionIds.length
        ? await db
              .select({
                  versionId: agreementResponseStates.agreementVersionId,
                  interestedAt: agreementResponseStates.interestedAt,
                  waitingForTitles: agreementResponseStates.waitingForTitles,
                  responseExpiresAt: agreementResponseStates.responseExpiresAt
              })
              .from(agreementResponseStates)
              .where(inArray(agreementResponseStates.agreementVersionId, versionIds))
        : [];
    const adjustments = versionIds.length
        ? await db
              .select({
                  id: agreementAdjustmentRequests.id,
                  versionId: agreementAdjustmentRequests.versionId,
                  message: agreementAdjustmentRequests.message,
                  createdAt: agreementAdjustmentRequests.createdAt
              })
              .from(agreementAdjustmentRequests)
              .where(inArray(agreementAdjustmentRequests.versionId, versionIds))
              .orderBy(
                  desc(agreementAdjustmentRequests.createdAt),
                  desc(agreementAdjustmentRequests.id)
              )
              .limit(101)
        : [];
    const terms = offeredVersionId
        ? await agreementModel.findVersionWithLines({ tx: db, versionId: offeredVersionId })
        : null;
    const { blocking, problems } = terms
        ? await readManualActivationBlockers({ tx: db, terms })
        : { blocking: [], problems: [] };
    const { warnings } = await classifyAgreementOfferBlockers({
        db,
        rows: blocking,
        lineVerticals: blocking.map(({ vertical }) => vertical)
    });
    return {
        states: states.map((row) => ({
            ...row,
            interestedAt: row.interestedAt?.toISOString() ?? null,
            responseExpiresAt: row.responseExpiresAt?.toISOString() ?? null
        })),
        adjustments: adjustments
            .slice(0, 100)
            .map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
        hasMore: adjustments.length > 100,
        warnings,
        problems
    };
}
