/**
 * The activated agreement as a title (HOS-3460, AC-3.20): one entry per included vertical, for the
 * surfaces that name the customer's plan. It is its own thing, never a child read as an ordinary
 * subscription, and it carries no amount, note or email.
 *
 * @module services/billing/agreement/read-own-agreement-titles
 */
import { type DrizzleClient, getDb, readOwnAgreementRows } from '@repo/db';
import type { VerticalEnum } from '@repo/schemas';

/** The payer states in which an activated agreement still is the customer's plan. */
const AGREEMENT_TITLE_STATUSES = [
    'ACTIVE',
    'GRACE_PERIOD',
    'SUSPENDED',
    'CANCEL_SCHEDULED'
] as const;

/** One of {@link AGREEMENT_TITLE_STATUSES}. */
export type AgreementTitleStatus = (typeof AGREEMENT_TITLE_STATUSES)[number];

/** The customer's agreed plan in one vertical. */
export interface OwnAgreementTitle {
    readonly agreementId: string;
    readonly vertical: VerticalEnum;
    /** The private plan of the line. */
    readonly planSlug: string;
    readonly planName: string;
    readonly planVersionId: string;
    /** The state of the payer, which every child follows. */
    readonly status: AgreementTitleStatus;
    readonly nextChargeAt: Date | null;
    readonly graceEndsAt: Date | null;
    readonly serviceEndsAt: Date | null;
}

const isTitleStatus = (status: string): status is AgreementTitleStatus =>
    (AGREEMENT_TITLE_STATUSES as readonly string[]).includes(status);

/**
 * Reads the agreed plans of one customer. An offer that was never activated is not a title.
 *
 * @param input.userId - The customer
 * @param input.tx - Optional transaction the reads run in
 * @returns `{ titles }`, one per included vertical of every activated agreement
 */
export async function readOwnAgreementTitles(input: {
    readonly userId: string;
    readonly tx?: DrizzleClient;
}): Promise<{ readonly titles: readonly OwnAgreementTitle[] }> {
    const rows = await readOwnAgreementRows({ userId: input.userId, tx: input.tx ?? getDb() });
    const titles = rows.entries.flatMap(({ agreement, version, payer }) => {
        if (agreement.status !== 'ACTIVE' || !payer || !isTitleStatus(payer.status)) return [];
        const status = payer.status;
        return rows.lines
            .filter(({ versionId }) => versionId === version.id)
            .map((line) => ({
                agreementId: agreement.id,
                vertical: line.vertical as VerticalEnum,
                planSlug: line.planSlug,
                planName: line.planName,
                planVersionId: line.planVersionId,
                status,
                // Only a card is charged on its own; a manual payer has no automatic date.
                nextChargeAt: payer.paymentMethod === 'CARD' ? payer.nextChargeAt : null,
                graceEndsAt: payer.graceEndsAt,
                serviceEndsAt: payer.serviceEndsAt
            }));
    });
    return { titles };
}
