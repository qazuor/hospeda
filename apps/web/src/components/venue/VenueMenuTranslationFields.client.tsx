/**
 * @file VenueMenuTranslationFields.client.tsx
 * @description The EN/PT translation fields for one carta section or dish
 * (HOS-1043), extracted out of `VenueMenuManager.client.tsx` to keep that
 * file's growth in check.
 *
 * The kit Disclosure supplies the native collapse and a visible chevron.
 * A refused save opens it so translations can still be cleared for recovery.
 *
 * The ES leg of each translated field is never edited here — it is the
 * section/item's own `name`/`description` input, already rendered by the
 * parent. Only `en`/`pt` are collected; `VenueMenuManager`'s
 * `buildI18nField` decides at save time whether the pair is complete enough
 * to submit.
 *
 * @module components/venue/VenueMenuTranslationFields
 */

import type { JSX } from 'react';
import { Disclosure } from '@/components/account/ui/Disclosure';
import { TextLink } from '@/components/account/ui/TextLink';
import { capAddonHref } from '@/lib/billing/addon-cap-offer';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './VenueMenuManager.module.css';

/** What one translation field patch carries. */
export interface MenuTranslationPatch {
    readonly nameEn?: string;
    readonly namePt?: string;
    readonly descriptionEn?: string;
    readonly descriptionPt?: string;
}

export interface MenuTranslationFieldsProps {
    readonly nameEn: string;
    readonly namePt: string;
    readonly descriptionEn: string;
    readonly descriptionPt: string;
    /** Whether the description pair renders at all — a section with no blurb has nothing to translate. */
    readonly hasDescription: boolean;
    /**
     * Whether the LAST save was refused for carrying a translation
     * (`isTranslationLocked` in the parent). Purely informational — the
     * fields stay enabled either way, because clearing them is the owner's
     * only way out of the lock, and a disabled field cannot be cleared.
     */
    readonly locked: boolean;
    readonly locale: SupportedLocale;
    /** Catalog plan name for the translation upsell, when available. */
    readonly planName?: string | null;
    readonly onChange: (patch: MenuTranslationPatch) => void;
}

/**
 * Renders the EN/PT input pair for a name and (optionally) a description,
 * behind the kit Disclosure.
 *
 * @param props - See {@link MenuTranslationFieldsProps}.
 * @returns The translation fields block.
 */
export function VenueMenuTranslationFields({
    nameEn,
    namePt,
    descriptionEn,
    descriptionPt,
    hasDescription,
    locked,
    locale,
    onChange
}: MenuTranslationFieldsProps): JSX.Element {
    const { t } = createTranslations(locale);

    return (
        <Disclosure
            className={styles.translationsBlock}
            defaultOpen={locked}
            summary={t('venue.owner.editor.menuManager.translations', 'Traducciones (EN/PT)')}
        >
            {locked && (
                <p className={styles.translationsLockedHint}>
                    {t(
                        'venue.owner.editor.menuManager.translationLockedHintNoPlan',
                        'Disponible en un plan pago. Borrá el inglés y el portugués para guardar la carta en español.'
                    )}{' '}
                    <TextLink
                        href={capAddonHref({
                            locale,
                            vertical: 'venue',
                            slug: 'venue-menu-translations'
                        })}
                    >
                        {t('billing.addons.viewAvailable')}
                    </TextLink>
                </p>
            )}
            <div className={styles.translationsGrid}>
                <input
                    className={styles.input}
                    type="text"
                    value={nameEn}
                    placeholder={t(
                        'venue.owner.editor.menuManager.nameEnPlaceholder',
                        'Nombre en inglés'
                    )}
                    aria-label={t('venue.owner.editor.menuManager.nameEn', 'Nombre en inglés')}
                    onChange={(event) => {
                        onChange({ nameEn: event.target.value });
                    }}
                />
                <input
                    className={styles.input}
                    type="text"
                    value={namePt}
                    placeholder={t(
                        'venue.owner.editor.menuManager.namePtPlaceholder',
                        'Nombre en portugués'
                    )}
                    aria-label={t('venue.owner.editor.menuManager.namePt', 'Nombre en portugués')}
                    onChange={(event) => {
                        onChange({ namePt: event.target.value });
                    }}
                />
                {hasDescription && (
                    <>
                        <input
                            className={styles.input}
                            type="text"
                            value={descriptionEn}
                            placeholder={t(
                                'venue.owner.editor.menuManager.descriptionEnPlaceholder',
                                'Descripción en inglés'
                            )}
                            aria-label={t(
                                'venue.owner.editor.menuManager.descriptionEn',
                                'Descripción en inglés'
                            )}
                            onChange={(event) => {
                                onChange({ descriptionEn: event.target.value });
                            }}
                        />
                        <input
                            className={styles.input}
                            type="text"
                            value={descriptionPt}
                            placeholder={t(
                                'venue.owner.editor.menuManager.descriptionPtPlaceholder',
                                'Descripción en portugués'
                            )}
                            aria-label={t(
                                'venue.owner.editor.menuManager.descriptionPt',
                                'Descripción en portugués'
                            )}
                            onChange={(event) => {
                                onChange({ descriptionPt: event.target.value });
                            }}
                        />
                    </>
                )}
            </div>
        </Disclosure>
    );
}
