import {
    accountClaimModel,
    addons,
    addonVersions,
    agreementLinks,
    agreements,
    agreementVersionItems,
    agreementVersionLines,
    agreementVersions,
    and,
    asc,
    count,
    desc,
    eq,
    getDb,
    inArray,
    isNull,
    manualPaymentModel,
    or,
    partnerApplicationModel,
    partners,
    plans,
    planVersions,
    privatePlanComplements,
    reconciliationMarks,
    safeIlike,
    subscriptions,
    users
} from '@repo/db';
import {
    AdminAgreementDetailResponseSchema,
    AdminAgreementListResponseSchema,
    AdminSubscriptionStatusSchema,
    ServiceErrorCode
} from '@repo/schemas';
import {
    childDisagrees,
    computeS11ServiceEnd,
    readAgreementOpenInstallment,
    readS11ServiceEndFacts,
    resolveAgreementPayer,
    resolveAgreementPayers,
    ServiceError
} from '@repo/service-core';
import { calculatePagination } from '../../utils/pagination.js';
import { readAdminAgreementResponses } from './read-admin-agreement-responses.js';

type Version = typeof agreementVersions.$inferSelect;

/**
 * Active terms win over an offered replacement, then the latest closed version. Among closed ones,
 * terms that were in force (`activatedAt`) win over a change that failed or was withdrawn.
 */
function currentVersion(versions: readonly Version[]): Version {
    const version =
        versions.find((row) => row.status === 'ACTIVE') ??
        versions.find((row) => row.status === 'OFFERED') ??
        versions
            .filter((row) => row.closedAt !== null)
            .sort(
                (a, b) =>
                    Number(b.activatedAt !== null) - Number(a.activatedAt !== null) ||
                    Number(b.closedAt) - Number(a.closedAt) ||
                    b.versionNumber - a.versionNumber
            )[0];
    if (!version) throw new Error('Agreement has no current version');
    return version;
}

/** Paginated admin list; every related read is batched across this page. */
export async function readAdminAgreements(input: {
    readonly page: number;
    readonly pageSize: number;
    readonly q?: string;
    readonly status?: 'OFFERED' | 'ACTIVE' | 'ENDED' | 'WITHDRAWN';
}) {
    const db = getDb();
    const where = and(
        input.status ? eq(agreements.status, input.status) : undefined,
        input.q
            ? or(safeIlike(agreements.tradeName, input.q), safeIlike(users.email, input.q))
            : undefined
    );
    const [{ total = 0 } = {}] = await db
        .select({ total: count() })
        .from(agreements)
        .innerJoin(users, eq(users.id, agreements.customerUserId))
        .where(where);
    const rows = await db
        .select({
            agreement: agreements,
            customer: { userId: users.id, email: users.email, displayName: users.displayName }
        })
        .from(agreements)
        .innerJoin(users, eq(users.id, agreements.customerUserId))
        .where(where)
        .orderBy(desc(agreements.createdAt), desc(agreements.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize);
    const ids = rows.map(({ agreement }) => agreement.id);
    const versions = ids.length
        ? await db
              .select()
              .from(agreementVersions)
              .where(inArray(agreementVersions.agreementId, ids))
              .orderBy(desc(agreementVersions.versionNumber))
        : [];
    const versionIds = versions.map((version) => version.id);
    const lines = versionIds.length
        ? await db
              .select()
              .from(agreementVersionLines)
              .where(inArray(agreementVersionLines.agreementVersionId, versionIds))
              .orderBy(asc(agreementVersionLines.vertical))
        : [];
    const payers = await resolveAgreementPayers({ tx: db, agreementIds: ids });
    return AdminAgreementListResponseSchema.parse({
        items: rows.map(({ agreement, customer }) => {
            const version = currentVersion(
                versions.filter((row) => row.agreementId === agreement.id)
            );
            return {
                agreementId: agreement.id,
                tradeName: agreement.tradeName,
                customer,
                status: agreement.status,
                currentVersion: {
                    versionId: version.id,
                    status: version.status,
                    paymentMethod: version.paymentMethod,
                    amountMinor: version.amountMinor,
                    cycle: version.cycle,
                    verticals: lines
                        .filter((line) => line.agreementVersionId === version.id)
                        .map((line) => line.vertical)
                },
                payerStatus: payers.get(agreement.id)?.status ?? null,
                createdAt: agreement.createdAt.toISOString()
            };
        }),
        pagination: calculatePagination({ page: input.page, pageSize: input.pageSize, total })
    });
}

/** Full staff projection, selecting only public link-state columns and the resolved payer's children. */
export async function readAdminAgreement(input: {
    readonly agreementId: string;
    readonly now: Date;
}) {
    const db = getDb();
    const [row] = await db
        .select({
            agreement: agreements,
            customer: { userId: users.id, email: users.email, displayName: users.displayName }
        })
        .from(agreements)
        .innerJoin(users, eq(users.id, agreements.customerUserId))
        .where(eq(agreements.id, input.agreementId));
    if (!row) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Agreement not found');
    const { agreement, customer } = row;
    const versions = await db
        .select()
        .from(agreementVersions)
        .where(eq(agreementVersions.agreementId, agreement.id))
        .orderBy(desc(agreementVersions.versionNumber));
    const versionIds = versions.map((version) => version.id);
    const lines = await db
        .select({
            agreementVersionId: agreementVersionLines.agreementVersionId,
            vertical: agreementVersionLines.vertical,
            planId: plans.id,
            planVersionId: planVersions.id,
            planName: plans.name
        })
        .from(agreementVersionLines)
        .innerJoin(planVersions, eq(planVersions.id, agreementVersionLines.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(inArray(agreementVersionLines.agreementVersionId, versionIds))
        .orderBy(asc(agreementVersionLines.vertical));
    const complements = lines.length
        ? await db
              .select({
                  planVersionId: privatePlanComplements.planVersionId,
                  addonVersionId: addonVersions.id,
                  slug: addons.slug,
                  name: addons.name,
                  quantity: privatePlanComplements.quantity
              })
              .from(privatePlanComplements)
              .innerJoin(addonVersions, eq(addonVersions.id, privatePlanComplements.addonVersionId))
              .innerJoin(addons, eq(addons.id, addonVersions.addonId))
              .where(
                  inArray(
                      privatePlanComplements.planVersionId,
                      lines.map((line) => line.planVersionId)
                  )
              )
              .orderBy(asc(addons.slug))
        : [];
    const items = await db
        .select()
        .from(agreementVersionItems)
        .where(inArray(agreementVersionItems.agreementVersionId, versionIds))
        .orderBy(asc(agreementVersionItems.position));
    const payer = await resolveAgreementPayer({ tx: db, agreementId: agreement.id });
    const endsIfScheduledAt =
        payer?.status === 'ACTIVE'
            ? computeS11ServiceEnd({
                  now: input.now,
                  ...(await readS11ServiceEndFacts({ tx: db, subscription: payer }))
              }).serviceEndsAt
            : null;
    const children = payer
        ? await db
              .select()
              .from(subscriptions)
              .where(eq(subscriptions.payerSubscriptionId, payer.id))
              .orderBy(asc(subscriptions.id))
        : [];
    const subjects = payer ? [payer.id, ...children.map((child) => child.id)] : [];
    const marks = subjects.length
        ? await db
              .select()
              .from(reconciliationMarks)
              .where(
                  and(
                      inArray(reconciliationMarks.subscriptionId, subjects),
                      isNull(reconciliationMarks.liftedAt),
                      inArray(reconciliationMarks.reason, [
                          'HIJA_DE_ACUERDO_DESALINEADA',
                          'ADDON_SOBRE_HIJA_DE_ACUERDO',
                          'VERSION_DE_ACUERDO_SIN_APLICAR',
                          'ACTIVACION_SOBRE_VERSION_CERRADA'
                      ])
                  )
              )
        : [];
    const selected = currentVersion(versions);
    const [link] = await db
        .select({
            locale: agreementLinks.locale,
            expiresAt: agreementLinks.expiresAt,
            consumedAt: agreementLinks.consumedAt,
            revokedAt: agreementLinks.revokedAt,
            revokeReason: agreementLinks.revokeReason
        })
        .from(agreementLinks)
        .where(eq(agreementLinks.agreementVersionId, selected.id))
        .orderBy(desc(agreementLinks.createdAt), desc(agreementLinks.id))
        .limit(1);
    const [partner] = await db
        .select({ id: partners.id })
        .from(partners)
        .where(eq(partners.ownerUserId, customer.userId))
        .limit(1);
    const open = await readAgreementOpenInstallment({ tx: db, payer });
    const installment =
        open && payer
            ? await manualPaymentModel.findAwaitingInstallment({ tx: db, subscriptionId: payer.id })
            : null;
    return AdminAgreementDetailResponseSchema.parse({
        agreementId: agreement.id,
        tradeName: agreement.tradeName,
        customer: {
            ...customer,
            claimed: !(await accountClaimModel.isUnclaimed({ userId: customer.userId }, db)),
            hasPartnerProfile: Boolean(partner),
            accountLocale: await partnerApplicationModel.readAccountLocaleByUserId({
                tx: db,
                userId: customer.userId
            })
        },
        status: agreement.status,
        endReason: agreement.endReason,
        endedAt: agreement.endedAt?.toISOString() ?? null,
        internalNotes: agreement.internalNotes,
        responseHistory: await readAdminAgreementResponses({
            db,
            versionIds,
            offeredVersionId: versions.find((version) => version.status === 'OFFERED')?.id
        }),
        versions: versions.map((version) => ({
            versionId: version.id,
            versionNumber: version.versionNumber,
            changeKind: version.changeKind,
            status: version.status,
            paymentMethod: version.paymentMethod,
            amountMinor: version.amountMinor,
            currency: version.currency,
            cycle: version.cycle,
            graceDays: version.graceDays,
            lines: lines
                .filter((line) => line.agreementVersionId === version.id)
                .map(({ agreementVersionId: _version, ...line }) => ({
                    ...line,
                    complements: complements
                        .filter((item) => item.planVersionId === line.planVersionId)
                        .map(({ planVersionId: _plan, ...item }) => item)
                })),
            items: items
                .filter((item) => item.agreementVersionId === version.id)
                .map((item) => item.text),
            activatedAt: version.activatedAt?.toISOString() ?? null,
            closedAt: version.closedAt?.toISOString() ?? null,
            createdAt: version.createdAt.toISOString()
        })),
        payer: payer
            ? {
                  subscriptionId: payer.id,
                  status: payer.status,
                  nextChargeAt: payer.nextChargeAt?.toISOString() ?? null,
                  graceEndsAt: payer.graceEndsAt?.toISOString() ?? null,
                  serviceEndsAt: payer.serviceEndsAt?.toISOString() ?? null,
                  endsIfScheduledAt: endsIfScheduledAt?.toISOString() ?? null
              }
            : null,
        openInstallment: open && installment ? { ...open, manualPaymentId: installment.id } : null,
        children: children.map((child) => ({
            subscriptionId: child.id,
            vertical: child.vertical,
            status: child.status,
            misaligned: payer
                ? childDisagrees({
                      payer: {
                          ...payer,
                          status: AdminSubscriptionStatusSchema.parse(payer.status)
                      },
                      child: { ...child, status: AdminSubscriptionStatusSchema.parse(child.status) }
                  })
                : false,
            openMarkId: marks.find((mark) => mark.subscriptionId === child.id)?.id ?? null
        })),
        link: link
            ? {
                  state: link.consumedAt
                      ? 'CONSUMED'
                      : link.revokedAt
                        ? 'REVOKED'
                        : link.expiresAt <= input.now
                          ? 'EXPIRED'
                          : 'OPEN',
                  locale: link.locale,
                  expiresAt: link.expiresAt.toISOString(),
                  consumedAt: link.consumedAt?.toISOString() ?? null,
                  revokeReason: link.revokeReason
              }
            : {
                  state: 'NONE',
                  locale: null,
                  expiresAt: null,
                  consumedAt: null,
                  revokeReason: null
              },
        openMarks: marks.map((mark) => ({
            markId: mark.id,
            reason: mark.reason,
            subscriptionId: mark.subscriptionId
        }))
    });
}
