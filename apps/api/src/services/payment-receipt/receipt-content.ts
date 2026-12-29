/**
 * Turns a receipt and its details into the exact strings the PDF prints
 * (HOS-2682).
 *
 * Pure and synchronous: the layout module only places what this returns, so
 * every rule about WHAT the document says (which fields appear, how a missing
 * one is left out, how a promo is named) is tested here without opening a
 * PDF.
 *
 * Missing data is left out, never printed as a placeholder: a manual payment
 * has no amount and no provider, an add-on has no vertical, a payment without a
 * promo has no promo line.
 *
 * A receipt issued since HOS-2687 carries a data snapshot frozen at issue time.
 * When it has one, the plan, vertical, cycle and period come from it (they are
 * true of the payment by construction, whatever changed since), and when it
 * proved the money too, the document prints the subtotal, one discount line per
 * promo code and the total. Without a snapshot (every older receipt) the
 * document prints exactly what it did before: the amount paid and the promo
 * codes, no subtotal and no discount amount, because nothing stored the price
 * in force on the day of the payment.
 *
 * @module services/payment-receipt/receipt-content
 */

import { BRAND_CONTACT_EMAIL, BRAND_PHONE_DISPLAY } from '@repo/config';
import type { ReceiptSnapshotAgreementLine, ReceiptSnapshotDiscount } from '@repo/schemas';
import {
    RECEIPT_COPY,
    RECEIPT_CURRENCY_LABELS,
    RECEIPT_CYCLE_LABELS,
    RECEIPT_METHOD_LABELS,
    RECEIPT_VERTICAL_LABELS
} from './receipt-copy.js';
import type { ReceiptDetails } from './receipt-details-read.js';
import type { OwnReceipt } from './receipt-read.js';
import { describeReceiptRefund } from './receipt-refund.js';

/** One label/value pair. */
export interface ReceiptField {
    readonly label: string;
    readonly value: string;
}

/** Everything the document prints, already worded. */
export interface ReceiptContent {
    /** `N.º 000042`. */
    readonly numberLabel: string;
    /** Lines of the "Pagado por" column (payer name, then email), only those known. */
    readonly paidBy: readonly string[];
    /** The Hospeda account the payment belongs to (name, email), minus what repeats the payer. */
    readonly account: readonly string[];
    /** Number and dates, right column. */
    readonly meta: readonly ReceiptField[];
    /** The one row of the concepts table. */
    readonly line: {
        readonly title: string;
        readonly subtitle: string | null;
        /** What an agreement includes, one entry per line (HOS-3558); absent otherwise. */
        readonly included?: readonly string[];
        readonly period: string | null;
        readonly amount: string | null;
    };
    /**
     * Subtotal and one line per promo code, printed above the total (HOS-2687).
     * `null` when the receipt has no snapshot that proved its amounts.
     */
    readonly breakdown: {
        readonly subtotal: ReceiptField;
        readonly discounts: readonly ReceiptField[];
    } | null;
    /**
     * What was given back (HOS-3027), printed under the total. `null` when nothing was refunded.
     * `title` says «Devuelto» only for a refund that equals the amount paid.
     */
    readonly refund: {
        readonly title: string;
        readonly rows: readonly ReceiptField[];
    } | null;
    /** The highlighted total band. */
    readonly total: ReceiptField;
    /** "Datos del pago" section. */
    readonly payment: readonly ReceiptField[];
    /** Hospeda's contact data for the footer. */
    readonly contact: readonly string[];
}

/** Formats minor units the way the email does: `$1.500,00`. */
export function formatReceiptAmount(input: {
    readonly amountMinor: number;
    readonly currency: string;
}): string {
    const formatted = (input.amountMinor / 100).toLocaleString('es-AR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    const symbol = input.currency === 'ARS' ? '$' : `${input.currency} `;
    return `${symbol}${formatted}`;
}

/** `26/11/2026`, in Argentina's zone so the date matches the one in the email. */
export function formatReceiptDate(input: { readonly date: Date }): string {
    return input.date.toLocaleDateString('es-AR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: 'America/Argentina/Buenos_Aires'
    });
}

/** `01/11/2026 al 30/11/2026`: the end is exclusive, so the last covered day is printed. */
export function formatReceiptPeriod(input: {
    readonly start: Date | null;
    readonly end: Date | null;
}): string | null {
    if (!input.start) return null;
    const from = formatReceiptDate({ date: input.start });
    if (!input.end || input.end.getTime() <= input.start.getTime()) return from;
    const lastDay = new Date(input.end.getTime() - 1);
    return `${from} ${RECEIPT_COPY.periodRange} ${formatReceiptDate({ date: lastDay })}`;
}

/** The public site, read off the brand contact address so no domain is typed twice. */
export function brandSite(): string {
    const domain = BRAND_CONTACT_EMAIL.split('@')[1] ?? '';
    return domain ? `www.${domain}` : '';
}

function clean(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
}

/** Most discount lines the totals block prints before folding the rest into one. */
export const MAX_RECEIPT_DISCOUNT_ROWS = 4;

/**
 * One row per promo code, in order. Past {@link MAX_RECEIPT_DISCOUNT_ROWS} the
 * remaining codes fold into a single "Otros descuentos (N)" row with their sum,
 * so a stack of promos never pushes the page into its footer. Every code is
 * still named in the payment details.
 */
function discountRows(input: {
    readonly discounts: readonly ReceiptSnapshotDiscount[];
    readonly money: (minor: number) => string;
}): ReceiptField[] {
    const row = (line: ReceiptSnapshotDiscount): ReceiptField => ({
        label:
            line.discountKind === 'PERCENTAGE'
                ? `${RECEIPT_COPY.discount} ${line.code} (${line.value} %)`
                : `${RECEIPT_COPY.discount} ${line.code}`,
        // ASCII hyphen: the standard PDF face cannot encode U+2212.
        value: `-${input.money(line.amountMinor)}`
    });
    if (input.discounts.length <= MAX_RECEIPT_DISCOUNT_ROWS) return input.discounts.map(row);
    const shown = input.discounts.slice(0, MAX_RECEIPT_DISCOUNT_ROWS - 1);
    const folded = input.discounts.slice(MAX_RECEIPT_DISCOUNT_ROWS - 1);
    const foldedMinor = folded.reduce((sum, line) => sum + line.amountMinor, 0);
    return [
        ...shown.map(row),
        {
            label: `${RECEIPT_COPY.otherDiscounts} (${folded.length})`,
            value: `-${input.money(foldedMinor)}`
        }
    ];
}

/** One agreement line: its vertical, its plan and the complements it adds. */
function agreementLineText(line: ReceiptSnapshotAgreementLine): string {
    const vertical = RECEIPT_VERTICAL_LABELS[line.vertical];
    const complements = line.complements.map(({ name, quantity }) =>
        quantity > 1 ? `${name} x${quantity}` : name
    );
    const plan = [line.planName, ...complements].join(' + ');
    return vertical ? `${vertical}: ${plan}` : plan;
}

/** The refund block of the document (HOS-3027), or null when the receipt was not refunded. */
function buildRefundBlock(input: {
    readonly receipt: OwnReceipt;
    readonly money: (minor: number) => string;
}): ReceiptContent['refund'] {
    const verdict = describeReceiptRefund({ receipt: input.receipt });
    if (!verdict) return null;
    const rows: ReceiptField[] = [];
    if (verdict.refundedAt) {
        rows.push({
            label: RECEIPT_COPY.refundDate,
            value: formatReceiptDate({ date: verdict.refundedAt })
        });
    }
    rows.push({
        label: RECEIPT_COPY.refundAmount,
        value: input.money(verdict.refundedAmountMinor)
    });
    if (verdict.remainingMinor !== null) {
        rows.push({
            label: RECEIPT_COPY.refundRemaining,
            value: input.money(verdict.remainingMinor)
        });
    }
    const title =
        verdict.kind === 'full'
            ? RECEIPT_COPY.refundedFull
            : verdict.kind === 'partial'
              ? RECEIPT_COPY.refundedPartial
              : RECEIPT_COPY.refundedUnknown;
    return { title, rows };
}

/**
 * Words a receipt for print.
 *
 * @param input.receipt - The receipt row, as the owner read it.
 * @param input.details - What else could be read about the payment.
 * @returns The strings of every block of the document.
 */
export function buildReceiptContent(input: {
    readonly receipt: OwnReceipt;
    readonly details: ReceiptDetails;
}): ReceiptContent {
    const { receipt, details } = input;
    const isAddon = receipt.concept.kind === 'ADDON';

    const payerName = clean(receipt.payerName);
    const payerEmail = clean(receipt.payerEmail);
    const accountName = clean(details.accountName);
    const accountEmail = clean(details.accountEmail);
    const paidBy = [payerName, payerEmail].filter((part): part is string => part !== null);
    const account = [accountName, accountEmail].filter(
        (part): part is string => part !== null && !paidBy.includes(part)
    );
    const number = String(receipt.receiptNumber).padStart(6, '0');

    const meta: ReceiptField[] = [
        { label: RECEIPT_COPY.receiptNumber, value: number },
        { label: RECEIPT_COPY.issuedAt, value: formatReceiptDate({ date: receipt.issuedAt }) }
    ];
    if (details.paidAt) {
        meta.push({
            label: RECEIPT_COPY.paidAt,
            value: formatReceiptDate({ date: details.paidAt })
        });
    }

    // HOS-2687: a snapshot is true of the payment by construction, so its plan,
    // vertical, cycle and period win over what can be read today.
    const snapshot = receipt.snapshot ?? null;
    const verticalId = snapshot?.vertical ?? details.vertical;
    const vertical = verticalId ? RECEIPT_VERTICAL_LABELS[verticalId] : undefined;
    // The receipt row's concept name is today's plan too: only a fallback when the
    // plan is not known to have changed since the payment.
    const productName =
        clean(snapshot?.plan?.name) ??
        clean(details.productName) ??
        (details.planTrusted ? clean(receipt.concept.name) : null);
    const kindLabel = isAddon ? RECEIPT_COPY.addon : RECEIPT_COPY.subscription;
    // An agreement has one price for several verticals: it is named by its trade name.
    const agreement = snapshot?.agreement ?? details.agreement ?? null;
    const title = [kindLabel, agreement?.tradeName ?? vertical].filter(Boolean).join(' · ');
    const cycleId = snapshot?.cycle ?? details.cycle;
    const cycle = cycleId ? RECEIPT_CYCLE_LABELS[cycleId] : undefined;
    const subtitleParts = [
        productName ? (isAddon ? productName : `${RECEIPT_COPY.plan} ${productName}`) : null,
        cycle ? `${RECEIPT_COPY.cycle} ${cycle.toLowerCase()}` : null
    ].filter((part): part is string => part !== null);
    const period = snapshot?.period
        ? { start: new Date(snapshot.period.start), end: new Date(snapshot.period.end) }
        : { start: details.periodStart, end: details.periodEnd };

    const amounts = snapshot?.amounts ?? null;
    const paid = amounts
        ? { minor: amounts.totalMinor, currency: amounts.currency }
        : receipt.amountMinor !== null && receipt.currency !== null
          ? { minor: receipt.amountMinor, currency: receipt.currency }
          : null;
    const money = (minor: number): string =>
        formatReceiptAmount({ amountMinor: minor, currency: paid?.currency ?? 'ARS' });
    const breakdown = amounts
        ? {
              subtotal: { label: RECEIPT_COPY.subtotal, value: money(amounts.subtotalMinor) },
              discounts: discountRows({ discounts: amounts.discounts, money })
          }
        : null;
    const promoCodes = amounts
        ? [...new Set(amounts.discounts.map((line) => line.code))]
        : details.promoCodes;

    const payment: ReceiptField[] = [];
    if (details.method) {
        payment.push({ label: RECEIPT_COPY.method, value: RECEIPT_METHOD_LABELS[details.method] });
    }
    if (details.operationId) {
        payment.push({
            label:
                details.method === 'MANUAL'
                    ? RECEIPT_COPY.manualReference
                    : RECEIPT_COPY.operationId,
            value: details.operationId
        });
    }
    if (promoCodes.length > 0) {
        payment.push({ label: RECEIPT_COPY.promo, value: promoCodes.join(', ') });
    }
    if (paid) {
        payment.push({
            label: RECEIPT_COPY.currency,
            value: RECEIPT_CURRENCY_LABELS[paid.currency] ?? paid.currency
        });
    }

    const refund = buildRefundBlock({ receipt, money });

    return {
        numberLabel: `${RECEIPT_COPY.numberPrefix} ${number}`,
        paidBy,
        account,
        meta,
        line: {
            title,
            subtitle: subtitleParts.length > 0 ? subtitleParts.join(' · ') : null,
            ...(agreement ? { included: agreement.lines.map(agreementLineText) } : {}),
            period: formatReceiptPeriod(period),
            // With a breakdown the concept row carries the list price; the total is below.
            amount: breakdown ? breakdown.subtotal.value : paid ? money(paid.minor) : null
        },
        breakdown,
        refund,
        total: {
            // A manual installment stores no amount received: its proven figure is the
            // period's price, never worded as "paid".
            label:
                amounts?.totalSource === 'INSTALLMENT_PRICE'
                    ? RECEIPT_COPY.installmentTotal
                    : paid
                      ? RECEIPT_COPY.total
                      : RECEIPT_COPY.manualAmount,
            value: paid ? money(paid.minor) : ''
        },
        payment,
        contact: [BRAND_CONTACT_EMAIL, BRAND_PHONE_DISPLAY, brandSite()].filter(
            (part) => part !== ''
        )
    };
}
