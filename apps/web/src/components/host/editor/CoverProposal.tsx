import { getMediaUrl } from '@repo/media';
import { Button, PhotoTile } from '@/components/account/ui';
import type { ListingPhotoRow } from '@/lib/api/listing-photo-api';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PhotoSection.module.css';

interface CoverProposalProps {
    readonly row: ListingPhotoRow | null;
    readonly locale: SupportedLocale;
    readonly disabled: boolean;
    readonly onRemove: (row: ListingPhotoRow) => void;
}

/** A cover awaiting a decision or rejected, separate from the sortable gallery. */
export function CoverProposal({ row, locale, disabled, onRemove }: CoverProposalProps) {
    if (!row) return null;
    const { t } = createTranslations(locale);
    const rejected = row.moderationState === 'REJECTED';
    const label = rejected
        ? t('host.properties.editor.photo.coverProposalRejected')
        : t('host.properties.editor.photo.coverProposalPending');

    return (
        <section
            aria-label={label}
            className={styles.slot}
        >
            <h3 className={styles.slotLabel}>{label}</h3>
            <PhotoTile
                src={getMediaUrl(row.url, { preset: 'card' })}
                alt={row.alt ?? label}
                featured
            />
            {rejected && row.rejectionReason && <p>{row.rejectionReason}</p>}
            <Button
                variant="secondary"
                disabled={disabled}
                onClick={() => onRemove(row)}
            >
                {t('host.properties.editor.photo.removeCoverProposal')}
            </Button>
        </section>
    );
}
