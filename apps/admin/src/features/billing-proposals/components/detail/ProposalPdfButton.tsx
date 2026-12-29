import { DownloadIcon } from '@repo/icons';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { type ProposalPdf, type ProposalPdfInput, useProposalPdf } from '../../hooks';
import { getProposalErrorKey, isProposalGone } from '../../lib/proposal-errors';

/** Hands the file to the browser with the name the server gave it. */
function saveFile({ blob, fileName }: ProposalPdf): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

/** Downloads the stored PDF of an issued version. */
export function ProposalPdfButton({ id, number, versionNumber }: ProposalPdfInput) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const pdf = useProposalPdf();
    const isMounted = useRef(false);
    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
        };
    }, []);

    const download = async () => {
        try {
            // Awaited here, so the file is also saved when the person left the page meanwhile.
            saveFile(await pdf.mutateAsync({ id, number, versionNumber }));
        } catch (error) {
            // The text below the button is not there to be read, or is about to go.
            if (!isMounted.current || isProposalGone({ error }))
                addToast({ message: t(getProposalErrorKey({ error })), variant: 'error' });
        }
    };

    return (
        <div>
            <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pdf.isPending}
                aria-label={t('admin-commercial-proposals.detail.downloadVersion', {
                    version: versionNumber
                })}
                onClick={() => void download()}
            >
                <DownloadIcon
                    className="mr-1 h-4 w-4"
                    aria-hidden="true"
                />
                {t(
                    pdf.isPending
                        ? 'admin-commercial-proposals.detail.downloading'
                        : 'admin-commercial-proposals.detail.download'
                )}
            </Button>
            {pdf.isError && (
                <p
                    role="alert"
                    className="mt-1 max-w-60 text-destructive text-sm"
                >
                    {t(getProposalErrorKey({ error: pdf.error }))}
                </p>
            )}
        </div>
    );
}
