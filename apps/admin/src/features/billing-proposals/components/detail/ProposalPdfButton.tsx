import { DownloadIcon } from '@repo/icons';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { type ProposalPdf, type ProposalPdfInput, useProposalPdf } from '../../hooks';
import { getProposalErrorKey } from '../../lib/proposal-errors';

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
    const pdf = useProposalPdf();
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
                onClick={() => pdf.mutate({ id, number, versionNumber }, { onSuccess: saveFile })}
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
                    className="mt-1 text-destructive text-sm"
                >
                    {t(getProposalErrorKey({ error: pdf.error }))}
                </p>
            )}
        </div>
    );
}
