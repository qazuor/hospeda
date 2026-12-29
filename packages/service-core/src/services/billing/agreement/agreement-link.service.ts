/**
 * Issuing and revoking the signed agreement links (HOS-2211, "Agreement link",
 * AC-4.1, AC-4.3, AC-4.7, AC-4.9, AC-4.11, AC-4.16, AC-4.19).
 *
 * The plaintext token is returned exactly once and never logged; only its SHA-256 is
 * stored. The token lives in the URL fragment (`#t=<token>`) so it never reaches a log
 * or an access log. Every link of an offered version is unique and open, guaranteed by
 * `uq_agreement_link_open_agreement_version`.
 */

import { createHash, randomBytes } from 'node:crypto';
import {
    agreementLinkModel,
    agreementModel,
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    partnerApplicationModel,
    withTransaction
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { type Actor, ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import { readAgreementDefaults } from '../../platformSettings/agreement-settings.reader';
import {
    type AgreementLocale,
    normalizeAgreementLocale
} from '../subscription/authorization-return-url';
import type { AgreementRevokeReason } from './agreement-link-precedence';
import { assertNotOwnAgreement } from './assert-agreement-staff-access';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The partial unique index that allows one open link per version. */
const OPEN_LINK_CONSTRAINT = 'uq_agreement_link_open_agreement_version';

/** Hex SHA-256 of a link token; the only form of the token that is ever persisted. */
export const hashAgreementLinkToken = (token: string): string =>
    createHash('sha256').update(token).digest('hex');

/** A fresh 32-byte token, base64url-encoded. */
const mintToken = (): string => randomBytes(32).toString('base64url');

const versionNotOffered = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'The agreement version is not offered.',
        undefined,
        'AGREEMENT_VERSION_NOT_OFFERED'
    );

const concurrentIssue = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.ALREADY_EXISTS,
        'Another payment link was issued for this version at the same time.',
        undefined,
        'AGREEMENT_LINK_CONCURRENT_ISSUE'
    );

const missingPermission = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'Permission denied: BILLING_MANAGE_AGREEMENTS required to manage agreement links.',
        undefined,
        'FORBIDDEN'
    );

/** The locked, offered version the link hangs from. */
interface LockedOfferedVersion {
    readonly agreementId: string;
    readonly customerUserId: string;
    readonly versionId: string;
}

/**
 * Locks the agreement then its versions ("Lock order") and returns the single `OFFERED` version,
 * or `null` when the agreement has none. The staff member may not be its customer.
 *
 * @throws {@link ServiceError} `ADMINISTRATIVE_ACTION_FORBIDDEN` when actor and customer are the same
 * @throws {@link ServiceError} `AGREEMENT_VERSION_NOT_OFFERED` when the agreement does not exist
 */
async function lockOfferedVersion(input: {
    readonly actor: Actor;
    readonly agreementId: string;
    readonly tx: DrizzleClient;
}): Promise<LockedOfferedVersion | null> {
    const { actor, agreementId, tx } = input;
    const agreement = await agreementModel.lockAgreement({ agreementId, tx });
    if (!agreement) throw versionNotOffered();
    assertNotOwnAgreement({ actor, customerUserId: agreement.customerUserId });
    await agreementModel.lockVersions({ agreementId, tx });
    const [version] = await tx
        .select()
        .from(agreementVersions)
        .where(
            and(
                eq(agreementVersions.agreementId, agreementId),
                eq(agreementVersions.status, 'OFFERED')
            )
        );
    // `issue` refuses a DECREASE version (AC-4.9); only the INITIAL offered version is linkable.
    if (version?.changeKind !== 'INITIAL') return null;
    return {
        agreementId,
        customerUserId: agreement.customerUserId,
        versionId: version.id
    };
}

/** Whether the insert lost to another open link of the same version (AC-4.19), and only that. */
function isOpenLinkConflict(error: unknown): boolean {
    const cause = extractPostgresErrorCause(error);
    return cause?.code === '23505' && cause.constraint === OPEN_LINK_CONSTRAINT;
}

/**
 * Issuing a link (AC-4.1, AC-4.19): revoke every non-revoked link of the offered version with
 * `REGENERATED` and insert the new one, all in one transaction under the agreement -> version
 * locks. Returns the full URL exactly once; the plaintext token never leaves this function.
 *
 * @param input.actor - Staff holding `BILLING_MANAGE_AGREEMENTS`.
 * @param input.agreementId - The agreement whose offered version gets the link.
 * @param input.locale - Staff's pick; defaults to the customer's account locale (`es` fallback).
 * @param input.now - The caller's clock.
 * @param input.siteUrl - `HOSPEDA_SITE_URL`, the web origin the URL points at.
 */
export async function issueAgreementLink(input: {
    readonly actor: Actor;
    readonly agreementId: string;
    readonly locale?: string;
    readonly now: Date;
    readonly siteUrl: string;
}): Promise<{ readonly url: string; readonly expiresAt: Date; readonly locale: AgreementLocale }> {
    const { actor, agreementId, now, siteUrl } = input;
    if (!actor.permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS)) {
        throw missingPermission();
    }
    const token = mintToken();
    const tokenHash = hashAgreementLinkToken(token);
    return withTransaction(async (tx) => {
        const offered = await lockOfferedVersion({ actor, agreementId, tx });
        if (!offered) throw versionNotOffered();
        const { customerUserId, versionId } = offered;
        const locale = input.locale
            ? normalizeAgreementLocale(input.locale)
            : await partnerApplicationModel.readAccountLocaleByUserId({
                  tx,
                  userId: customerUserId
              });
        const defaults = await readAgreementDefaults({ tx });
        const expiresAt = new Date(now.getTime() + defaults.linkExpiryDays * DAY_MS);
        await agreementLinkModel.revokeByVersion(
            { versionId, openReason: 'REGENERATED', consumedReason: 'REGENERATED', now },
            tx
        );
        try {
            await agreementLinkModel.insert(
                {
                    tokenHash,
                    customerUserId,
                    agreementVersionId: versionId,
                    expiresAt,
                    locale,
                    createdBy: actor.id,
                    now
                },
                tx
            );
        } catch (error) {
            if (isOpenLinkConflict(error)) throw concurrentIssue();
            throw error;
        }
        return { url: `${siteUrl}/${locale}/acuerdo/#t=${token}`, expiresAt, locale };
    });
}

/**
 * Revoking links inside the caller's transaction (AC-4.7, AC-4.15): withdraw, replace, AG4
 * and activation. Open links get `reason`; consumed links get `consumedAs ?? reason`, so an
 * activation can revoke its consumed link with `ACTIVATED` (AC-4.15).
 *
 * @returns How many links were revoked.
 */
export async function revokeAgreementLinks(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly reason: AgreementRevokeReason;
    readonly now: Date;
    readonly consumedAs?: AgreementRevokeReason;
}): Promise<number> {
    const { tx, versionId, reason, now, consumedAs } = input;
    return agreementLinkModel.revokeByVersion(
        {
            versionId,
            openReason: reason,
            consumedReason: consumedAs ?? reason,
            now
        },
        tx
    );
}

/**
 * Staff revocation (AC-4.16): takes the same agreement -> version locks as {@link issueAgreementLink}
 * and revokes every non-revoked link of the offered version with `STAFF_REVOKED`. It is
 * idempotent: an agreement with no offered version (already active, withdrawn) revokes nothing.
 *
 * @returns How many links were revoked (`0` means there was nothing to revoke, a 204).
 */
export async function revokeAgreementLinksByStaff(input: {
    readonly actor: Actor;
    readonly agreementId: string;
    readonly now: Date;
}): Promise<{ readonly revoked: number }> {
    const { actor, agreementId, now } = input;
    if (!actor.permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS)) {
        throw missingPermission();
    }
    return withTransaction(async (tx) => {
        const offered = await lockOfferedVersion({ actor, agreementId, tx });
        // AC-4.16: with nothing left to revoke the call is a no-op, never a refusal.
        if (!offered) return { revoked: 0 };
        const revoked = await agreementLinkModel.revokeByVersion(
            {
                versionId: offered.versionId,
                openReason: 'STAFF_REVOKED',
                consumedReason: 'STAFF_REVOKED',
                now
            },
            tx
        );
        return { revoked };
    });
}
