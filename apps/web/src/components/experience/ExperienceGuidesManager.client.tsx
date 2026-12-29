/**
 * @file ExperienceGuidesManager.client.tsx
 * @description The owner's guide team (HOS-1040): add, edit and delete guides,
 * and upload or remove their photo.
 *
 * @module components/experience/ExperienceGuidesManager
 */

import {
    type AccommodationSpokenLanguage,
    AccommodationSpokenLanguageSchema,
    type ExperienceGuide,
    ExperienceGuideCreateSchema
} from '@repo/schemas';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import { Checkbox, CheckboxGroup } from '@/components/account/ui/Checkbox';
import { Field } from '@/components/account/ui/Field';
import { Section } from '@/components/account/ui/Section';
import { TextInput } from '@/components/account/ui/TextInput';
import { useConfirm } from '@/components/account/ui/use-confirm';
import { experienceGuidesApi } from '@/lib/api/experience-guides';
import type { ApiResult } from '@/lib/api/types';
import { translateApiError } from '@/lib/api-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { spokenLanguageLabel } from '@/lib/listing/listing-policies';
import styles from './ExperienceDepartures.module.css';

/**
 * Renders the guide team.
 *
 * @param props.locale - Active locale.
 */
export function ExperienceGuidesManager({ locale }: { readonly locale: SupportedLocale }) {
    const { t } = createTranslations(locale);
    const [result, setResult] =
        useState<ApiResult<{ readonly items: readonly ExperienceGuide[] }>>();
    const [editing, setEditing] = useState<ExperienceGuide | 'new'>();
    const [languages, setLanguages] = useState<readonly AccommodationSpokenLanguage[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const { confirm: askConfirm, confirmDialog } = useConfirm({ locale });

    const load = useCallback(async () => {
        setResult(await experienceGuidesApi.list());
    }, []);
    useEffect(() => {
        void load();
    }, [load]);

    function open(guide: ExperienceGuide | 'new') {
        setError('');
        setLanguages(guide === 'new' ? [] : guide.languages);
        setEditing(guide);
    }

    async function run(action: () => Promise<ApiResult<unknown>>, close = false) {
        setBusy(true);
        setError('');
        const response = await action();
        if (!response.ok) setError(translateApiError({ error: response.error, locale }));
        else if (close) setEditing(undefined);
        await load();
        setBusy(false);
    }

    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const name = String(new FormData(event.currentTarget).get('name') ?? '');
        const parsed = ExperienceGuideCreateSchema.safeParse({ name, languages });
        if (!parsed.success) {
            setError(
                t(
                    languages.length === 0
                        ? 'listing.departures.guides.languagesRequired'
                        : 'listing.departures.guides.nameInvalid'
                )
            );
            return;
        }
        const body = parsed.data;
        void run(
            () =>
                editing === 'new' || !editing
                    ? experienceGuidesApi.create({ body })
                    : experienceGuidesApi.patch({ guideId: editing.id, body }),
            true
        );
    }

    async function remove(guide: ExperienceGuide) {
        const confirmed = await askConfirm({
            title: t('listing.departures.guides.delete'),
            description: t('listing.departures.guides.confirmDelete', undefined, {
                name: guide.name
            }),
            confirmLabel: t('listing.departures.guides.delete'),
            cancelLabel: t('common.cancel')
        });
        if (confirmed) await run(() => experienceGuidesApi.remove({ guideId: guide.id }), true);
    }

    const languageList = (values: readonly AccommodationSpokenLanguage[]) =>
        values.map((language) => spokenLanguageLabel({ t, language })).join(', ');

    return (
        <Section
            helpId={sectionHelpId({ vertical: 'experience', slug: 'salidas' })}
            title={t('listing.departures.guides.listTitle')}
        >
            {!result && <p role="status">{t('listing.departures.loading')}</p>}
            {result && !result.ok && (
                <p role="alert">{translateApiError({ error: result.error, locale })}</p>
            )}
            {error && <p role="alert">{error}</p>}
            <div className={styles.toolbar}>
                <Button
                    disabled={busy}
                    onClick={() => open('new')}
                >
                    {t('listing.departures.guides.add')}
                </Button>
            </div>
            {editing && (
                <form
                    key={editing === 'new' ? 'new' : editing.id}
                    className={styles.form}
                    onSubmit={submit}
                >
                    <Field
                        locale={locale}
                        idParts={{ prefix: 'guide', name: 'name' }}
                        label={t('listing.departures.guides.name')}
                        required
                    >
                        <TextInput
                            name="name"
                            maxLength={80}
                            defaultValue={editing === 'new' ? '' : editing.name}
                        />
                    </Field>
                    <CheckboxGroup
                        legend={t('listing.departures.guides.languages')}
                        locale={locale}
                    >
                        {AccommodationSpokenLanguageSchema.options.map((language) => (
                            <Checkbox
                                key={language}
                                label={spokenLanguageLabel({ t, language })}
                                checked={languages.includes(language)}
                                onChange={(event) =>
                                    setLanguages(
                                        event.target.checked
                                            ? [...languages, language]
                                            : languages.filter((value) => value !== language)
                                    )
                                }
                            />
                        ))}
                    </CheckboxGroup>
                    <div className={styles.actions}>
                        <Button
                            type="submit"
                            disabled={busy}
                        >
                            {t('listing.departures.guides.save')}
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setEditing(undefined)}
                        >
                            {t('listing.departures.close')}
                        </Button>
                    </div>
                </form>
            )}
            {result?.ok && result.data.items.length === 0 && (
                <p>{t('listing.departures.guides.empty')}</p>
            )}
            {result?.ok && result.data.items.length > 0 && (
                <ul className={styles.stack}>
                    {result.data.items.map((guide) => (
                        <li
                            key={guide.id}
                            className={styles.row}
                        >
                            {guide.photoUrl && (
                                <img
                                    className={styles.avatar}
                                    src={guide.photoUrl}
                                    alt=""
                                    width={48}
                                    height={48}
                                />
                            )}
                            <strong>{guide.name}</strong>
                            <span>{languageList(guide.languages)}</span>
                            <label className={styles.upload}>
                                <span>{t('listing.departures.guides.photo')}</span>
                                <input
                                    type="file"
                                    accept="image/jpeg,image/png,image/webp"
                                    disabled={busy}
                                    onChange={(event) => {
                                        const file = event.target.files?.[0];
                                        event.target.value = '';
                                        if (!file) return;
                                        void run(() =>
                                            experienceGuidesApi.uploadPhoto({
                                                guideId: guide.id,
                                                file
                                            })
                                        );
                                    }}
                                />
                            </label>
                            <div className={styles.actions}>
                                {guide.photoUrl && (
                                    <Button
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() =>
                                            void run(() =>
                                                experienceGuidesApi.removePhoto({
                                                    guideId: guide.id
                                                })
                                            )
                                        }
                                    >
                                        {t('listing.departures.guides.removePhoto')}
                                    </Button>
                                )}
                                <Button
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={() => open(guide)}
                                >
                                    {t('listing.departures.guides.edit')}
                                </Button>
                                <Button
                                    variant="danger-ghost"
                                    disabled={busy}
                                    onClick={() => void remove(guide)}
                                >
                                    {t('listing.departures.guides.delete')}
                                </Button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            {confirmDialog}
        </Section>
    );
}
