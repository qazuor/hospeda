/**
 * @file ReceiptDownloadButton.client.tsx
 * @description The «Descargar» action of one receipt row (HOS-2713): saves the PDF without
 * leaving the page and says in place when it could not.
 */

import { useState } from 'react';
import { Button } from '@/components/account/ui';
import {
    buildReceiptFileName,
    buildReceiptPdfUrl,
    downloadReceiptPdf
} from '@/lib/account/receipt-links';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ReceiptDownloadButton.module.css';

/** Props of {@link ReceiptDownloadButton}. */
export interface ReceiptDownloadButtonProps {
    /** The receipt row id. */
    readonly receiptId: string;
    /** The receipt number, for the accessible name and the file name. */
    readonly receiptNumber: number | string;
    /** Page locale. */
    readonly locale: SupportedLocale;
}

/**
 * Renders the download button and, below it, the error line when a download failed.
 *
 * @param props - See {@link ReceiptDownloadButtonProps}.
 */
export function ReceiptDownloadButton({
    receiptId,
    receiptNumber,
    locale
}: ReceiptDownloadButtonProps) {
    const { t } = createTranslations(locale);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    async function download() {
        setBusy(true);
        setFailed(false);
        const result = await downloadReceiptPdf({
            url: buildReceiptPdfUrl({ locale, receiptId }),
            fileName: buildReceiptFileName({ receiptNumber })
        });
        setFailed(!result.ok);
        setBusy(false);
    }

    return (
        <span className={styles.root}>
            <Button
                variant="secondary"
                size="md"
                loading={busy}
                aria-label={t('account.subscription.receipts.downloadLabel', undefined, {
                    number: String(receiptNumber)
                })}
                onClick={() => void download()}
            >
                {t('account.subscription.receipts.download')}
            </Button>
            {failed && (
                <span
                    role="alert"
                    className={styles.error}
                >
                    {t('account.subscription.receipts.downloadError')}
                </span>
            )}
        </span>
    );
}
