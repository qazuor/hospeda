import { formatDate, formatNumber, type Locale, trans } from '@repo/i18n';
import { MARKET_TIMEZONE } from '@repo/utils';
import type { AgreementNoticeSubject } from './agreement-notice-subject.js';
import { AgreementNoticeSubjectSchema } from './agreement-notice-subject.js';

/** Locales accepted by agreement notice payloads. */
export const AgreementNoticeLocaleSchema = ['es', 'en', 'pt'] as const;
export type AgreementNoticeLocale = (typeof AgreementNoticeLocaleSchema)[number];

/** Parses the shared fields from a larger agreement notice payload. */
export function agreementNoticeSubjectOf(data: Record<string, unknown>): AgreementNoticeSubject {
    const parsed = AgreementNoticeSubjectSchema.safeParse({
        agreement: data.agreement,
        accountUnclaimed: data.accountUnclaimed
    });
    if (!parsed.success) throw new TypeError('Invalid agreement notice subject');
    return parsed.data;
}

/** Parses the locale carried by an agreement notice. */
export function agreementNoticeLocaleOf(value: unknown): AgreementNoticeLocale {
    if (value === 'es' || value === 'en' || value === 'pt') return value;
    throw new TypeError('Invalid agreement notice locale');
}

function read(locale: Locale, key: string): string {
    const value = trans[locale][key];
    if (typeof value !== 'string') throw new Error(`Missing agreement notice copy: ${key}`);
    return value;
}

/** Reads one agreement-notice translation and replaces its named values. */
export function agreementNoticeText(input: {
    readonly locale: AgreementNoticeLocale;
    readonly key: string;
    readonly values?: Readonly<Record<string, string | number>>;
}): string {
    const template = read(input.locale, `notifications.${input.key}`);
    return template.replace(/\{\{([^}]+)\}\}/g, (placeholder, name: string) => {
        const value = input.values?.[name];
        return value === undefined ? placeholder : String(value);
    });
}

/**
 * Formats a market-local day (`YYYY-MM-DD`, from `getLocalDateString`) in the recipient's
 * locale. The day is pinned to Argentina noon so the calendar day never shifts whatever the
 * process time zone is; the recipient locale alone decides the wording.
 */
export function agreementNoticeDate(input: {
    readonly locale: AgreementNoticeLocale;
    readonly value: string;
}): string {
    return formatDate({
        date: new Date(`${input.value}T12:00:00.000Z`),
        locale: input.locale,
        options: {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            timeZone: MARKET_TIMEZONE
        }
    });
}

/** Formats an ARS amount in centavos for the recipient, without decimals when it has none. */
export function agreementNoticeAmount(input: {
    readonly locale: AgreementNoticeLocale;
    readonly amountMinor: number;
}): string {
    return formatNumber({
        value: input.amountMinor / 100,
        locale: input.locale,
        options: {
            style: 'currency',
            currency: 'ARS',
            currencyDisplay: 'symbol',
            ...(input.amountMinor % 100 === 0
                ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
                : {})
        }
    });
}

/** Resolves vertical catalog keys to public localized names. */
export function agreementNoticeLines(input: {
    readonly locale: AgreementNoticeLocale;
    readonly subject: AgreementNoticeSubject;
}): readonly { readonly vertical: string; readonly planName: string }[] {
    return input.subject.agreement.lines.map((line) => ({
        vertical: read(input.locale, `notifications.agreementNotices.verticals.${line.vertical}`),
        planName: line.planName
    }));
}

/**
 * Resolves the public lines together with their complements, by customer-facing name (the
 * `billing.addon.<slug>.name` entry, else the add-on's name) with the quantity only when it
 * is above 1 (AC-14.9). Only the confirmation and installment mails list complements.
 */
export function agreementNoticeLinesWithComplements(input: {
    readonly locale: AgreementNoticeLocale;
    readonly subject: AgreementNoticeSubject;
    readonly complementsIntroKey: string;
}): readonly AgreementSuspensionLine[] {
    const lines = agreementNoticeLines(input);
    return lines.map((line, index) => {
        const complements = input.subject.agreement.lines[index]?.complements ?? [];
        if (complements.length === 0) return line;
        return {
            ...line,
            addonIntro: read(input.locale, `notifications.${input.complementsIntroKey}`),
            addons: complements.map(({ slug, name, quantity }) => {
                const translated = trans[input.locale][`billing.addon.${slug}.name`];
                const label = typeof translated === 'string' && translated ? translated : name;
                return quantity > 1
                    ? agreementNoticeText({
                          locale: input.locale,
                          key: 'agreementConfirmed.complementWithQuantity',
                          values: { name: label, quantity }
                      })
                    : label;
            })
        };
    });
}

/** One resolved agreement suspension line, with its one-time add-ons already localized. */
export interface AgreementSuspensionLine {
    readonly vertical: string;
    readonly planName: string;
    readonly detail?: string;
    readonly addonIntro?: string;
    readonly addons?: readonly string[];
}

/**
 * Renders the one-time add-ons of one suspension line as a single intro plus one item per
 * add-on, excluding `USER`-scope add-ons: those apply to the person across every compatible
 * vertical (D20 P7b), not to an agreement vertical, and the payer's suspension does not touch
 * them, so listing them as "lost" would be false. Returns `null` when no add-on is left.
 */
function oneTimeAddonsOf(
    value: unknown,
    locale: AgreementNoticeLocale
): { readonly intro: string; readonly items: readonly string[] } | null {
    if (value === undefined) return null;
    if (!Array.isArray(value)) throw new TypeError('Invalid agreement suspension addons');
    const items: string[] = [];
    for (const addon of value) {
        if (!addon || typeof addon !== 'object' || Array.isArray(addon))
            throw new TypeError('Invalid agreement suspension addon');
        const record = addon as Record<string, unknown>;
        if (
            typeof record.name !== 'string' ||
            typeof record.remainingDays !== 'number' ||
            !Number.isInteger(record.remainingDays) ||
            record.remainingDays < 1
        )
            throw new TypeError('Invalid agreement suspension addon');
        if (record.scope === 'USER') continue;
        const singular = record.remainingDays === 1;
        items.push(
            agreementNoticeText({
                locale,
                key: `agreementNotices.oneTimeAddonItem_${singular ? 'one' : 'other'}`,
                values: singular
                    ? { name: record.name }
                    : { name: record.name, days: record.remainingDays }
            })
        );
    }
    if (items.length === 0) return null;
    return {
        intro: read(locale, 'notifications.agreementNotices.oneTimeAddonIntro'),
        items
    };
}

/** Resolves suspension lines and their per-line Tourist VIP and one-time add-on consequences. */
export function agreementSuspensionLines(input: {
    readonly locale: AgreementNoticeLocale;
    readonly value: unknown;
}): readonly AgreementSuspensionLine[] {
    if (!input.value || typeof input.value !== 'object' || Array.isArray(input.value))
        throw new TypeError('Invalid agreement suspension lines');
    const lines = (input.value as { readonly lines?: unknown }).lines;
    if (!Array.isArray(lines) || lines.length === 0)
        throw new TypeError('Invalid agreement suspension lines');
    return lines.map((line) => {
        if (!line || typeof line !== 'object' || Array.isArray(line))
            throw new TypeError('Invalid agreement suspension line');
        const record = line as Record<string, unknown>;
        if (
            typeof record.vertical !== 'string' ||
            typeof record.planName !== 'string' ||
            typeof record.touristVipLost !== 'boolean'
        )
            throw new TypeError('Invalid agreement suspension line');
        const addons = oneTimeAddonsOf(record.oneTimeAddons, input.locale);
        return {
            vertical: read(
                input.locale,
                `notifications.agreementNotices.verticals.${record.vertical}`
            ),
            planName: record.planName,
            ...(record.touristVipLost
                ? {
                      detail: read(input.locale, 'notifications.agreementNotices.touristVipLost')
                  }
                : {}),
            ...(addons ? { addonIntro: addons.intro, addons: addons.items } : {})
        };
    });
}

/** Shared account action copy for agreement notices. */
export function agreementNoticeAccountCopy(locale: AgreementNoticeLocale) {
    return {
        accountCta: read(locale, 'notifications.agreementNotices.accountCta'),
        activateAccount: read(locale, 'notifications.agreementNotices.activateAccount')
    };
}
