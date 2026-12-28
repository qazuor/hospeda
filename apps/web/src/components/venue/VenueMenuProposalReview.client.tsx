import { useState } from 'react';
import { Button } from '@/components/account/ui/Button';
import type { MenuTranslationProposal } from '@/lib/api/venue-menu-translation';
import type { TranslationFn } from '@/lib/i18n';
import styles from './VenueMenuManager.module.css';
import type { MenuTranslationPatch } from './VenueMenuTranslationFields.client';

const fields = {
    nameEn: 'venue.owner.editor.menuManager.nameEn',
    namePt: 'venue.owner.editor.menuManager.namePt',
    descriptionEn: 'venue.owner.editor.menuManager.descriptionEn',
    descriptionPt: 'venue.owner.editor.menuManager.descriptionPt'
} as const;

/** Review and optionally correct one row before copying it to the save draft. */
export function VenueMenuProposalReview({
    t,
    proposal,
    maxNameLength,
    disabled,
    onAccept,
    onDiscard
}: {
    readonly t: TranslationFn;
    readonly proposal: MenuTranslationProposal;
    readonly maxNameLength: number;
    readonly disabled: boolean;
    readonly onAccept: (patch: MenuTranslationPatch) => void;
    readonly onDiscard: () => void;
}) {
    const [corrections, setCorrections] = useState<MenuTranslationPatch>({});
    const values = {
        nameEn: proposal.nameI18n?.en,
        namePt: proposal.nameI18n?.pt,
        descriptionEn: proposal.descriptionI18n?.en,
        descriptionPt: proposal.descriptionI18n?.pt,
        ...corrections
    };
    const keys = Object.keys(fields) as (keyof MenuTranslationPatch)[];
    return (
        <fieldset
            className={styles.proposal}
            disabled={disabled}
        >
            <legend>{t('venueMenuAi.review')}</legend>
            <p>{t('venueMenuAi.reviewHint')}</p>
            <div className={styles.proposalFields}>
                {keys.map((key) =>
                    values[key] === undefined ? null : (
                        <label
                            key={key}
                            className={styles.proposalField}
                        >
                            {t(fields[key])}
                            <input
                                className={styles.input}
                                value={values[key]}
                                maxLength={key.startsWith('name') ? maxNameLength : 500}
                                onChange={(event) =>
                                    setCorrections({ ...corrections, [key]: event.target.value })
                                }
                            />
                        </label>
                    )
                )}
            </div>
            <div className={styles.proposalActions}>
                <Button
                    size="sm"
                    disabled={keys.some((key) => values[key] !== undefined && !values[key]?.trim())}
                    onClick={() =>
                        onAccept(
                            Object.fromEntries(
                                keys.flatMap((key) => {
                                    const value = values[key];
                                    return value === undefined ? [] : [[key, value.trim()]];
                                })
                            )
                        )
                    }
                >
                    {t('venueMenuAi.accept')}
                </Button>
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={onDiscard}
                >
                    {t('venueMenuAi.discard')}
                </Button>
            </div>
        </fieldset>
    );
}
