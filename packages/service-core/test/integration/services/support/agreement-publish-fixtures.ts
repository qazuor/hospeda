/** Fixtures of publishing a new version of an agreement (HOS-3379, HOS-3391, HOS-3410). */
import { agreements, agreementVersions, asc, eq, reconciliationMarks } from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import { readAgreementVersionTerms } from '../../../../src/services/billing/agreement/read-agreement-version-terms.js';
import { getServiceTestDb } from '../helpers.js';

/** The stored terms of a version, with what the new one changes. */
export async function termsOf(
    versionId: string,
    changes: Partial<AgreementVersionTerms> = {}
): Promise<AgreementVersionTerms> {
    const current = await readAgreementVersionTerms({ tx: getServiceTestDb(), versionId });
    return { ...current, ...changes };
}

/** Every version of an agreement, by number. */
export const versionsOf = (agreementId: string) =>
    getServiceTestDb()
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, agreementId))
        .orderBy(asc(agreementVersions.versionNumber));

/** The agreement row. */
export async function agreementRow(agreementId: string) {
    const [row] = await getServiceTestDb()
        .select()
        .from(agreements)
        .where(eq(agreements.id, agreementId));
    return row;
}

/** The reasons of the marks on a subscription. */
export async function markReasons(subscriptionId: string) {
    const rows = await getServiceTestDb()
        .select()
        .from(reconciliationMarks)
        .where(eq(reconciliationMarks.subscriptionId, subscriptionId));
    return rows.map((row) => row.reason);
}
