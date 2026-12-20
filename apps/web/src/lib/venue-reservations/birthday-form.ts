/**
 * @file birthday-form.ts
 * @description Form model of the venue birthday benefit editor (HOS-2278): the draft the
 * form edits, its limits (the same numbers the API enforces) and the pure rules that
 * decide whether it can be saved.
 *
 * @module lib/venue-reservations/birthday-form
 */

import {
    VENUE_BIRTHDAY_BENEFIT_DESCRIPTION_MAX,
    VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MAX,
    VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MIN,
    VENUE_BIRTHDAY_BENEFIT_TITLE_MAX
} from '@repo/schemas';

/** The three languages of a benefit text. */
export const BENEFIT_LOCALES = ['es', 'en', 'pt'] as const;

/** One of the benefit languages. */
export type BenefitLocale = (typeof BENEFIT_LOCALES)[number];

/** A benefit text in every language (`en` and `pt` may be empty). */
export type BenefitText = Readonly<Record<BenefitLocale, string>>;

/** The benefit as the editor reads and writes it (the API body, minus nothing). */
export interface BirthdayBenefitDraft {
    readonly titleI18n: BenefitText;
    readonly descriptionI18n: BenefitText;
    readonly minPartySize: number | null;
    readonly requiresId: boolean;
    readonly validWeekdays: readonly number[] | null;
    readonly isActive: boolean;
}

/** Limits shown by the counters; they mirror the schema. */
export const BENEFIT_LIMITS = {
    title: VENUE_BIRTHDAY_BENEFIT_TITLE_MAX,
    description: VENUE_BIRTHDAY_BENEFIT_DESCRIPTION_MAX,
    minParty: VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MIN,
    maxParty: VENUE_BIRTHDAY_BENEFIT_MIN_PARTY_MAX
} as const;

/** An empty draft: active, no minimum, every day, no ID requirement. */
export const EMPTY_BENEFIT_DRAFT: BirthdayBenefitDraft = {
    titleI18n: { es: '', en: '', pt: '' },
    descriptionI18n: { es: '', en: '', pt: '' },
    minPartySize: null,
    requiresId: false,
    validWeekdays: null,
    isActive: true
};

/** Why a draft cannot be saved yet. */
export type BenefitDraftError =
    | 'title_required'
    | 'description_required'
    | 'too_long'
    | 'min_party_range'
    | 'weekdays_empty';

/**
 * Validates a draft the way the API will, so the form can point at the problem
 * before sending. Spanish is the source and is required; every language respects the ceiling.
 *
 * @param params.draft - The draft to check.
 */
export function validateBenefitDraft({
    draft
}: {
    readonly draft: BirthdayBenefitDraft;
}): readonly BenefitDraftError[] {
    const errors = new Set<BenefitDraftError>();
    if (!draft.titleI18n.es.trim()) errors.add('title_required');
    if (!draft.descriptionI18n.es.trim()) errors.add('description_required');
    for (const locale of BENEFIT_LOCALES) {
        if (draft.titleI18n[locale].trim().length > BENEFIT_LIMITS.title) errors.add('too_long');
        if (draft.descriptionI18n[locale].trim().length > BENEFIT_LIMITS.description) {
            errors.add('too_long');
        }
    }
    const min = draft.minPartySize;
    if (
        min !== null &&
        (!Number.isInteger(min) || min < BENEFIT_LIMITS.minParty || min > BENEFIT_LIMITS.maxParty)
    ) {
        errors.add('min_party_range');
    }
    if (draft.validWeekdays !== null && draft.validWeekdays.length === 0)
        errors.add('weekdays_empty');
    return [...errors];
}

/**
 * Toggles one weekday in a selection. Selecting all seven days collapses to `null`
 * ("every day"), and an empty selection stays an empty list so the form can flag it.
 *
 * @param params.current - The current selection (`null` = every day).
 * @param params.day - `0` Sunday .. `6` Saturday.
 */
export function toggleWeekday({
    current,
    day
}: {
    readonly current: readonly number[] | null;
    readonly day: number;
}): readonly number[] | null {
    const base = current ?? [0, 1, 2, 3, 4, 5, 6];
    const next = base.includes(day)
        ? base.filter((d) => d !== day)
        : [...base, day].sort((a, b) => a - b);
    return next.length === 7 ? null : next;
}

/**
 * Normalizes a draft for the API: trims every text.
 *
 * @param params.draft - The draft to send.
 */
export function toBenefitBody({
    draft
}: {
    readonly draft: BirthdayBenefitDraft;
}): BirthdayBenefitDraft {
    const trim = (text: BenefitText): BenefitText => ({
        es: text.es.trim(),
        en: text.en.trim(),
        pt: text.pt.trim()
    });
    return {
        ...draft,
        titleI18n: trim(draft.titleI18n),
        descriptionI18n: trim(draft.descriptionI18n)
    };
}
