/**
 * @file VenueBirthdayBenefitForm.client.tsx
 * @description The "Cumpleaños" section of the venue editor (HOS-2278): ONE birthday
 * benefit per venue, shown on the listing like a sign and claimed at the venue.
 *
 * The section saves through `PUT`/`DELETE .../birthday-benefit` (it owns its
 * endpoint, like the capacity form) and reports to the editor's save bar and chip. Without the plan key the form is replaced by the standard locked state,
 * and the API also rejects the write with `403 ENTITLEMENT_REQUIRED`, which this form
 * handles too. Every text the owner types is plain text: it is rendered as text on the
 * public page, never as HTML.
 *
 * @module components/account/reservations/VenueBirthdayBenefitForm
 */

import { useEffect, useMemo, useState } from 'react';
import { EditorSaveBar } from '@/components/account/editor-shell/EditorSaveBar';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import {
    Alert,
    Button,
    Checkbox,
    CheckboxGroup,
    Field,
    LockedState,
    Switch,
    Textarea,
    TextInput
} from '@/components/account/ui';
import type { SaveOutcome } from '@/components/account/ui/use-save-bar';
import type { ApiError } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import {
    BENEFIT_LIMITS,
    BENEFIT_LOCALES,
    type BenefitDraftError,
    type BenefitLocale,
    type BirthdayBenefitDraft,
    EMPTY_BENEFIT_DRAFT,
    toBenefitBody,
    toBenefitDraft,
    toggleWeekday,
    validateBenefitDraft
} from '@/lib/venue-reservations/birthday-form';
import {
    deleteBirthdayBenefit,
    getBirthdayBenefit,
    putBirthdayBenefit
} from '@/lib/venue-reservations/group-api';
import styles from './VenueSectionForm.module.css';

/** Props of {@link VenueBirthdayBenefitForm}. */
export interface VenueBirthdayBenefitFormProps {
    /** Venue listing id. */
    readonly venueId: string;
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** `locked` when the owner's plan lacks the group reservations key. */
    readonly sectionState: 'available' | 'locked';
    /** Cheapest plan that includes the benefit, or `null` while no plan does. */
    readonly upsellPlanName: string | null;
}

type Status = 'loading' | 'ready' | 'saving' | 'deactivating';

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

/**
 * Editor of the venue's birthday benefit.
 *
 * @param props - See {@link VenueBirthdayBenefitFormProps}.
 */
export function VenueBirthdayBenefitForm({
    venueId,
    locale,
    sectionState,
    upsellPlanName
}: VenueBirthdayBenefitFormProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [draft, setDraft] = useState<BirthdayBenefitDraft>(EMPTY_BENEFIT_DRAFT);
    /** What the venue has stored; the form is dirty while it differs. */
    const [stored, setStored] = useState<BirthdayBenefitDraft>(EMPTY_BENEFIT_DRAFT);
    const [status, setStatus] = useState<Status>('loading');
    /** The banner text with its own tone, so a later status change cannot recolor a notice. */
    const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);
    const [errors, setErrors] = useState<readonly BenefitDraftError[]>([]);
    const [lockedByApi, setLockedByApi] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await getBirthdayBenefit({ venueId });
            if (cancelled) return;
            if (!result.ok) {
                setNotice({ text: t('venue.birthday.editor.loadFailed'), tone: 'danger' });
                setStatus('ready');
                return;
            }
            if (result.data.benefit) {
                const next = toBenefitDraft({ benefit: result.data.benefit });
                setDraft(next);
                setStored(next);
            }
            setStatus('ready');
        })();
        return () => {
            cancelled = true;
        };
    }, [venueId, t]);

    const locked = sectionState === 'locked' || lockedByApi;
    const busy = status !== 'ready';
    const isDirty = JSON.stringify(draft) !== JSON.stringify(stored);

    const setText = ({
        field,
        locale: lang,
        value
    }: {
        readonly field: 'titleI18n' | 'descriptionI18n';
        readonly locale: BenefitLocale;
        readonly value: string;
    }) => setDraft((current) => ({ ...current, [field]: { ...current[field], [lang]: value } }));

    /** Locks the section on a 403 of the plan; otherwise returns the message to show. */
    const failureMessage = (error: ApiError): string | undefined => {
        if (error.status === 403 && error.code === 'ENTITLEMENT_REQUIRED') {
            setLockedByApi(true);
            return undefined;
        }
        return translateApiError({
            error,
            locale,
            fallback: t('venue.birthday.editor.saveFailed')
        });
    };

    const save = async (): Promise<SaveOutcome> => {
        const found = validateBenefitDraft({ draft });
        setErrors(found);
        if (found.length > 0) return { ok: false };
        setNotice(null);
        // Locks the fields and «Desactivar»: the response replaces the draft.
        setStatus('saving');
        try {
            const result = await putBirthdayBenefit({ venueId, benefit: toBenefitBody({ draft }) });
            if (!result.ok) return { ok: false, message: failureMessage(result.error) };
            const next = result.data.benefit
                ? toBenefitDraft({ benefit: result.data.benefit })
                : draft;
            setDraft(next);
            setStored(next);
            return { ok: true };
        } finally {
            setStatus('ready');
        }
    };

    const discard = () => {
        setDraft(stored);
        setErrors([]);
    };

    const handleDeactivate = async () => {
        if (locked || busy) return;
        setNotice(null);
        setStatus('deactivating');
        const result = await deleteBirthdayBenefit({ venueId });
        setStatus('ready');
        if (result.ok) {
            setDraft((current) => ({ ...current, isActive: false }));
            setStored((current) => ({ ...current, isActive: false }));
            setNotice({ text: t('venue.birthday.editor.deactivated'), tone: 'success' });
            return;
        }
        const message = failureMessage(result.error);
        if (message) setNotice({ text: message, tone: 'danger' });
    };

    if (locked) {
        return (
            <EditorSection
                locale={locale}
                title={t('venue.birthday.editor.title')}
                helpId={sectionHelpId({ vertical: 'venue', slug: 'cumpleanos' })}
            >
                <div data-testid="birthday-benefit-locked">
                    <LockedState
                        locale={locale}
                        reason={{
                            kind: 'plan',
                            feature: t('venue.birthday.editor.title'),
                            description: upsellPlanName
                                ? t('venue.birthday.editor.lockedMessage', undefined, {
                                      plan: upsellPlanName
                                  })
                                : t('venue.birthday.editor.lockedMessageNoPlan'),
                            plans: upsellPlanName ? [{ name: upsellPlanName }] : [],
                            plansHref: buildUrl({
                                locale,
                                path: PRICING_PAGE_PATH_BY_AUDIENCE.venue
                            })
                        }}
                    />
                </div>
            </EditorSection>
        );
    }

    const has = (error: BenefitDraftError) => errors.includes(error);
    const days = draft.validWeekdays;

    return (
        <EditorSection
            locale={locale}
            title={t('venue.birthday.editor.title')}
            helpId={sectionHelpId({ vertical: 'venue', slug: 'cumpleanos' })}
        >
            <form
                className={styles.form}
                onSubmit={(event) => event.preventDefault()}
                noValidate
            >
                <p className={styles.intro}>{t('venue.birthday.editor.description')}</p>

                <div className={styles.switchRow}>
                    <Switch
                        aria-label={t('venue.birthday.editor.active')}
                        checked={draft.isActive}
                        onCheckedChange={(isActive) =>
                            setDraft((current) => ({ ...current, isActive }))
                        }
                        disabled={busy}
                    />
                    <span aria-hidden="true">{t('venue.birthday.editor.active')}</span>
                </div>

                {BENEFIT_LOCALES.map((lang) => (
                    <section
                        key={lang}
                        className={styles.block}
                        aria-labelledby={`birthday-lang-${lang}`}
                    >
                        <h3
                            id={`birthday-lang-${lang}`}
                            className={styles.blockTitle}
                        >
                            {t(`venue.birthday.editor.language.${lang}`)}
                        </h3>
                        <Field
                            label={t('venue.birthday.editor.titleLabel')}
                            locale={locale}
                            required={lang === 'es'}
                            optional={lang !== 'es'}
                            error={
                                lang === 'es' && has('title_required')
                                    ? t('venue.birthday.editor.errors.titleRequired')
                                    : undefined
                            }
                        >
                            <TextInput
                                value={draft.titleI18n[lang]}
                                maxLength={BENEFIT_LIMITS.title}
                                disabled={busy}
                                onChange={(event) =>
                                    setText({
                                        field: 'titleI18n',
                                        locale: lang,
                                        value: event.target.value
                                    })
                                }
                            />
                        </Field>
                        <Field
                            label={t('venue.birthday.editor.descriptionLabel')}
                            locale={locale}
                            required={lang === 'es'}
                            optional={lang !== 'es'}
                            error={
                                lang === 'es' && has('description_required')
                                    ? t('venue.birthday.editor.errors.descriptionRequired')
                                    : undefined
                            }
                        >
                            <Textarea
                                limit={BENEFIT_LIMITS.description}
                                locale={locale}
                                rows={3}
                                value={draft.descriptionI18n[lang]}
                                disabled={busy}
                                onChange={(event) =>
                                    setText({
                                        field: 'descriptionI18n',
                                        locale: lang,
                                        value: event.target.value
                                    })
                                }
                            />
                        </Field>
                    </section>
                ))}

                <Field
                    label={t('venue.birthday.editor.minParty')}
                    locale={locale}
                    optional
                    hint={t('venue.birthday.editor.minPartyHint')}
                    error={
                        has('min_party_range')
                            ? t('venue.birthday.editor.errors.minParty')
                            : undefined
                    }
                >
                    <TextInput
                        type="number"
                        inputMode="numeric"
                        min={BENEFIT_LIMITS.minParty}
                        max={BENEFIT_LIMITS.maxParty}
                        value={draft.minPartySize === null ? '' : String(draft.minPartySize)}
                        disabled={busy}
                        onChange={(event) => {
                            const raw = event.target.value;
                            setDraft((current) => ({
                                ...current,
                                minPartySize: raw === '' ? null : Number(raw)
                            }));
                        }}
                    />
                </Field>

                <CheckboxGroup
                    legend={t('venue.birthday.editor.weekdays')}
                    locale={locale}
                    hint={t('venue.birthday.editor.weekdaysHint')}
                    error={
                        has('weekdays_empty')
                            ? t('venue.birthday.editor.errors.weekdays')
                            : undefined
                    }
                    disabled={busy}
                    className={styles.days}
                >
                    {WEEKDAYS.map((day) => (
                        <Checkbox
                            key={day}
                            label={t(`venue.birthday.weekdays.${day}`)}
                            checked={days === null || days.includes(day)}
                            onChange={() =>
                                setDraft((current) => ({
                                    ...current,
                                    validWeekdays: toggleWeekday({
                                        current: current.validWeekdays,
                                        day
                                    })
                                }))
                            }
                        />
                    ))}
                </CheckboxGroup>

                <div className={styles.switchRow}>
                    <Switch
                        aria-label={t('venue.birthday.editor.requiresId')}
                        checked={draft.requiresId}
                        onCheckedChange={(requiresId) =>
                            setDraft((current) => ({ ...current, requiresId }))
                        }
                        disabled={busy}
                    />
                    <span aria-hidden="true">{t('venue.birthday.editor.requiresId')}</span>
                </div>

                {has('too_long') && (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {t('venue.birthday.editor.errors.tooLong')}
                    </Alert>
                )}

                <div
                    role="status"
                    aria-live="polite"
                >
                    {notice && (
                        <Alert
                            tone={notice.tone}
                            locale={locale}
                        >
                            {notice.text}
                        </Alert>
                    )}
                </div>

                <div className={styles.actions}>
                    <Button
                        type="button"
                        variant="secondary"
                        disabled={busy}
                        onClick={handleDeactivate}
                    >
                        {t('venue.birthday.editor.deactivate')}
                    </Button>
                </div>

                <EditorSaveBar
                    locale={locale}
                    isDirty={isDirty}
                    onSave={save}
                    onDiscard={discard}
                />
            </form>
        </EditorSection>
    );
}
