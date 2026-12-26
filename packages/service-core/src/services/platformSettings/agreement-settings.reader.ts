/**
 * System read of the commercial agreement settings (HOS-2211).
 *
 * The callers (wizard publish, activation link, sweeps) have no settings actor
 * to gate on, so this bypasses {@link PlatformSettingsService.get}'s permission
 * check; admin screens go through the service.
 */
import { type DrizzleClient, PlatformSettingsModel } from '@repo/db';
import {
    AGREEMENT_DEFAULTS,
    type AgreementDefaultsValue,
    AgreementDefaultsValueSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types';

/** Input of {@link readAgreementDefaults}. */
export interface ReadAgreementDefaultsInput {
    /** Caller transaction, when the read must join it. */
    readonly tx?: DrizzleClient;
    /** Model override for tests. */
    readonly model?: PlatformSettingsModel;
}

/**
 * The agreement defaults in force.
 *
 * An absent row answers {@link AGREEMENT_DEFAULTS}. A stored value that fails
 * the schema throws: every write goes through Zod, so only a hand edit can
 * produce it, and falling back would silently raise `maxChargeMinor` back to the
 * provider ceiling. Read errors propagate.
 *
 * @param input.tx - Optional transaction
 * @returns The stored values, or the defaults
 * @throws ServiceError `INTERNAL_ERROR` when the stored row is invalid
 */
export async function readAgreementDefaults({
    tx,
    model = new PlatformSettingsModel()
}: ReadAgreementDefaultsInput = {}): Promise<AgreementDefaultsValue> {
    const row = await model.findByKey('billing.agreementDefaults', tx);
    if (!row) return { ...AGREEMENT_DEFAULTS };
    const parsed = AgreementDefaultsValueSchema.safeParse(row.value);
    if (!parsed.success) {
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Stored billing.agreementDefaults value failed schema validation'
        );
    }
    return parsed.data;
}
