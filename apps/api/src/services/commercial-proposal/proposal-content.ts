/**
 * @module services/commercial-proposal/proposal-content
 *
 * Turns a stored version into the blocks the PDF draws (HOS-3278, spec section
 * 9). It is the barrier for internal data: the renderer only receives
 * {@link ProposalPrintable}, which has no field for a plan name, a plan id, the
 * "adjusted" flag, a slug or the recipient's email. A customer never reads which
 * plan a line was based on or that it was changed.
 */

import { BRAND_CONTACT_EMAIL, BRAND_PHONE_DISPLAY } from '@repo/config';
import { formatCurrency, formatDate, formatNumber } from '@repo/i18n';
import { type CommercialProposalContent, isUnlimitedLimit } from '@repo/schemas';
import type { ProposalRenderInput } from '@repo/service-core';
import { MARKET_TIMEZONE } from '@repo/utils';
import { brandSite } from '../payment-receipt/receipt-content';
import { PROPOSAL_COPY, type ProposalCopy } from './proposal-copy';
import { buildProposalMetadataTitle, formatProposalNumber } from './proposal-file-name';

/** A label beside its value. */
export interface ProposalField {
    readonly label: string;
    readonly value: string;
}

/** What one vertical includes. */
export interface ProposalVerticalBlock {
    readonly title: string;
    /** The subtitles of each group, in the version's language. */
    readonly groupTitles: {
        readonly features: string;
        readonly limits: string;
        readonly complements: string;
    };
    /** Features, with their quota when they have one. */
    readonly features: readonly { readonly label: string; readonly quota: string | null }[];
    /** Limits of the line. Complements are NOT added to them. */
    readonly limits: readonly ProposalField[];
    readonly complements: readonly { readonly name: string; readonly quantity: string }[];
}

/** Everything the PDF prints, already worded, in the order it is drawn. */
export interface ProposalPrintable {
    readonly metadata: { readonly title: string; readonly issuedAt: Date };
    /** Watermark of a draft preview, `null` on an issued version. */
    readonly watermark: string | null;
    readonly header: {
        readonly title: string;
        readonly number: string;
        readonly version: string;
        readonly issuedAt: ProposalField;
        readonly validUntil: ProposalField;
    };
    readonly preparedFor: {
        readonly title: string;
        readonly name: string;
        readonly company: string | null;
    };
    readonly verticals: readonly ProposalVerticalBlock[];
    readonly alsoIncluded: { readonly title: string; readonly items: readonly string[] } | null;
    readonly total: {
        readonly label: string;
        readonly amount: string;
        readonly period: string;
        readonly paymentMethod: ProposalField;
    };
    readonly conditions: { readonly title: string; readonly text: string };
    /** Repeated on every page. */
    readonly footer: {
        readonly contact: readonly string[];
        readonly reference: string;
        readonly pageOf: ProposalCopy['pageOf'];
    };
}

/** Builds the block of one line from what the customer may read of it. */
function toVerticalBlock({
    line,
    copy,
    locale
}: {
    readonly line: CommercialProposalContent['lines'][number];
    readonly copy: ProposalCopy;
    readonly locale: ProposalRenderInput['locale'];
}): ProposalVerticalBlock {
    const amount = (value: number): string =>
        isUnlimitedLimit({ value }) ? copy.unlimited : formatNumber({ value, locale });
    return {
        title: copy.verticals[line.vertical],
        groupTitles: {
            features: copy.groupFeatures,
            limits: copy.groupLimits,
            complements: copy.groupComplements
        },
        features: line.entitlements.map(({ label, quota }) => ({
            label,
            quota: quota === null ? null : amount(quota)
        })),
        limits: line.limits.map(({ label, value }) => ({ label, value: amount(value) })),
        complements: line.complements.map(({ name, quantity }) => ({
            name,
            quantity: `× ${quantity}`
        }))
    };
}

/**
 * Builds the printable blocks of a proposal in its language.
 *
 * @param input - The version to print
 * @returns What the renderer draws
 */
export function buildProposalContent(input: ProposalRenderInput): ProposalPrintable {
    const { locale, content } = input;
    const copy = PROPOSAL_COPY[locale];
    const longDate = (date: Date, timeZone: string): string =>
        formatDate({ date, locale, options: { dateStyle: 'long', timeZone } });
    const reference = `${formatProposalNumber(input.number)} v${input.versionNumber}`;

    return {
        metadata: {
            title: buildProposalMetadataTitle({
                locale,
                number: input.number,
                versionNumber: input.versionNumber
            }),
            issuedAt: input.issuedAt
        },
        watermark: input.isDraft ? copy.draftWatermark : null,
        header: {
            title: copy.title,
            number: formatProposalNumber(input.number),
            version: `v${input.versionNumber}`,
            issuedAt: { label: copy.issuedAt, value: longDate(input.issuedAt, MARKET_TIMEZONE) },
            validUntil: {
                label: copy.validUntil,
                // A date with no time: read as an Argentine instant it would
                // print the previous day.
                value: longDate(new Date(`${input.validUntil}T00:00:00.000Z`), 'UTC')
            }
        },
        preparedFor: {
            title: copy.preparedFor,
            name: input.recipientName,
            company: input.recipientCompany
        },
        verticals: content.lines.map((line) => toVerticalBlock({ line, copy, locale })),
        alsoIncluded:
            content.items.length > 0 ? { title: copy.alsoIncluded, items: content.items } : null,
        total: {
            label: copy.total,
            // The currency is explicit: by default `en` prints dollars and `pt` reais.
            amount: formatCurrency({ value: input.amountMinor / 100, locale, currency: 'ARS' }),
            period: input.cycle === 'monthly' ? copy.perMonth : copy.perYear,
            paymentMethod: {
                label: copy.paymentMethod,
                value: copy.paymentMethods[input.paymentMethod]
            }
        },
        conditions: { title: copy.conditions, text: input.conditionsText },
        footer: {
            contact: [BRAND_CONTACT_EMAIL, BRAND_PHONE_DISPLAY, brandSite()].filter(
                (part) => part !== ''
            ),
            reference,
            pageOf: copy.pageOf
        }
    };
}
