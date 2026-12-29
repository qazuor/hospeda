import { type DrizzleClient, PlatformSettingsModel } from '@repo/db';
import { ManualPaymentInstructionsValueSchema, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';

/**
 * How to pay an agreement, as staff wrote it in `billing.manualPaymentInstructions` (D30).
 *
 * It is plain text in one language: the readers print it as written, with its line breaks. A
 * stored value that fails the schema throws, like the other agreement settings: only a hand edit
 * can produce it.
 *
 * @param input.tx - The caller's transaction, when the read must join it
 * @returns The trimmed text, or `null` when it was never set or is blank: the reader then shows
 *   the default copy
 * @throws ServiceError `INTERNAL_ERROR` when the stored row is invalid
 */
export async function readAgreementHowToPay({
    tx
}: {
    readonly tx?: DrizzleClient;
} = {}): Promise<string | null> {
    const row = await new PlatformSettingsModel().findByKey(
        'billing.manualPaymentInstructions',
        tx
    );
    if (!row) return null;
    const parsed = ManualPaymentInstructionsValueSchema.safeParse(row.value);
    if (!parsed.success)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Stored billing.manualPaymentInstructions value failed schema validation'
        );
    return parsed.data.text.trim() || null;
}
