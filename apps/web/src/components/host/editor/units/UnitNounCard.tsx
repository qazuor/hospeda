/**
 * @file UnitNounCard.tsx
 * @description Lets the owner of a complex choose the word for its units (HOS-55), and shows how
 * the listing will say it before it is saved.
 */

import { UNIT_NOUNS, type UnitNoun } from '@repo/schemas';
import { useState } from 'react';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Button } from '@/components/account/ui/Button';
import { Field } from '@/components/account/ui/Field';
import { Select } from '@/components/account/ui/Select';
import { unitsApi } from '@/lib/api/unit-endpoints';
import { translateApiError } from '@/lib/api-errors';
import { formatUnitCounts } from '@/lib/billing/unit-fit';
import { hardNavigate } from '@/lib/hard-navigate';
import { sectionHelpId } from '@/lib/help/section-help-id';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { queueToastForNextPage } from '@/store/toast-store';
import styles from './UnitGroupList.module.css';
import { readUnitWords } from './unit-words';

const ROOT = 'accommodation-units.editor';

/** Props of {@link UnitNounCard}. */
export interface UnitNounCardProps {
    readonly locale: SupportedLocale;
    readonly accommodationId: string;
    /** The saved word. */
    readonly unitNoun: UnitNoun;
    /** How many units the public page shows. With none, the preview says only the word. */
    readonly count: number;
    /** Called with the word once it is saved. */
    readonly onSaved: (unitNoun: UnitNoun) => void;
}

/**
 * The card "Cómo las llamás". After saving it loads the page again: the title and the menu of the
 * editor say the word too, and they come from the server.
 *
 * @param props - See {@link UnitNounCardProps}.
 */
export function UnitNounCard({
    locale,
    accommodationId,
    unitNoun,
    count,
    onSaved
}: UnitNounCardProps) {
    const { t } = createTranslations(locale);
    const [chosen, setChosen] = useState(unitNoun);
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function save(): Promise<void> {
        setIsSaving(true);
        setError(null);
        const result = await unitsApi.setNoun({ accommodationId, unitNoun: chosen });
        setIsSaving(false);
        if (!result.ok) {
            setError(
                translateApiError({
                    error: result.error,
                    locale,
                    fallback: t(`${ROOT}.word.error`)
                })
            );
            return;
        }
        onSaved(chosen);
        queueToastForNextPage({
            type: 'success',
            message: t(`${ROOT}.word.saved`, undefined, {
                nouns: readUnitWords({ unitNoun: chosen, t }).nouns
            })
        });
        hardNavigate({ href: window.location.href, replace: true });
    }

    return (
        <EditorSection
            locale={locale}
            title={t(`${ROOT}.word.title.${readUnitWords({ unitNoun: chosen, t }).gender}`)}
            helpId={sectionHelpId({ vertical: 'accommodation', slug: 'unidades' })}
            subject={{ family: 'COMPLEX', unitNoun }}
        >
            <div className={styles.word}>
                <Field
                    locale={locale}
                    idParts={{ prefix: 'units', name: 'unitNoun' }}
                    label={t(`${ROOT}.word.label`)}
                    hint={t(`${ROOT}.word.help`)}
                    error={error ?? undefined}
                >
                    <Select
                        value={chosen}
                        disabled={isSaving}
                        onChange={({ target }) => {
                            const next = UNIT_NOUNS.find((noun) => noun === target.value);
                            if (next) setChosen(next);
                        }}
                    >
                        {UNIT_NOUNS.map((noun) => (
                            <option
                                key={noun}
                                value={noun}
                            >
                                {t(`${ROOT}.sectionTitle.${noun}`)}
                            </option>
                        ))}
                    </Select>
                </Field>
                <p
                    className={styles.preview}
                    aria-live="polite"
                >
                    {t(`${ROOT}.word.preview`, undefined, {
                        units:
                            count > 0
                                ? formatUnitCounts({ counts: [{ noun: chosen, count }], locale })
                                : readUnitWords({ unitNoun: chosen, t }).nouns
                    })}
                </p>
                <Button
                    size="lg"
                    loading={isSaving}
                    disabled={chosen === unitNoun}
                    onClick={() => void save()}
                >
                    {t(`${ROOT}.word.save`)}
                </Button>
            </div>
        </EditorSection>
    );
}
