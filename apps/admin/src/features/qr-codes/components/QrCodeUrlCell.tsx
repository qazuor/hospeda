import { CopyValueButton } from '@/components/shared/CopyValueButton';
import { useTranslations } from '@/hooks/use-translations';

/**
 * The two URLs of one QR code, in full (HOS-2679).
 *
 * The list used to truncate the destination to one line, which hid exactly the
 * part an operator came to check: the query string. Both URLs now wrap with
 * `break-all` and carry their own copy button.
 *
 * - `targetUrl` — where a scan ends up, as stored.
 * - `scanUrl` — what the printed symbol encodes (`{site}/qr/{slug}/`).
 */

/** Props for {@link QrCodeUrlCell}. */
export type QrCodeUrlCellProps = {
    /** The stored destination. */
    readonly targetUrl: string;
    /** The URL the printed symbol encodes. */
    readonly scanUrl: string;
};

/**
 * Renders the destination and the scan URL of one row.
 *
 * @param props - {@link QrCodeUrlCellProps}
 * @returns The cell.
 */
export function QrCodeUrlCell({ targetUrl, scanUrl }: QrCodeUrlCellProps) {
    const { t } = useTranslations();

    return (
        <div className="min-w-56 max-w-md space-y-1.5 text-sm">
            <div className="flex items-start gap-1">
                <span className="break-all">{targetUrl}</span>
                <CopyValueButton
                    value={targetUrl}
                    label={t('admin-qr-codes.urls.copyTarget')}
                    copiedMessage={t('admin-qr-codes.urls.copied')}
                    failedMessage={t('admin-qr-codes.urls.copyFailed')}
                />
            </div>
            <div className="flex items-start gap-1 text-muted-foreground text-xs">
                <span className="shrink-0 font-medium">{t('admin-qr-codes.urls.scanLabel')}</span>
                <span className="break-all font-mono">{scanUrl}</span>
                <CopyValueButton
                    value={scanUrl}
                    label={t('admin-qr-codes.urls.copyScan')}
                    copiedMessage={t('admin-qr-codes.urls.copied')}
                    failedMessage={t('admin-qr-codes.urls.copyFailed')}
                />
            </div>
        </div>
    );
}
