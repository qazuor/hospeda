import { formatDate, type Locale, trans } from '@repo/i18n';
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

/** Formats an ISO day for the recipient's locale. */
export function agreementNoticeDate(input: {
    readonly locale: AgreementNoticeLocale;
    readonly value: string;
}): string {
    return formatDate({
        date: new Date(`${input.value}T12:00:00.000Z`),
        locale: input.locale,
        options: { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }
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

/** Resolves suspension lines and their per-line Tourist VIP consequence. */
export function agreementSuspensionLines(input: {
    readonly locale: AgreementNoticeLocale;
    readonly value: unknown;
}): readonly { readonly vertical: string; readonly planName: string; readonly detail?: string }[] {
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
                : {})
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
