import type { ProposalPdf } from '../hooks/use-proposal-pdf';

/** Opens a tab synchronously in the user's click, before any network request. */
export function reservePdfTab(): Window | null {
    const tab = window.open('');
    if (tab) tab.opener = null;
    return tab;
}

/** Displays bytes in the reserved tab, or downloads if the tab was blocked or closed. */
export function openPdfBlob({
    pdf,
    tab
}: {
    readonly pdf: ProposalPdf;
    readonly tab: Window | null;
}): void {
    const url = URL.createObjectURL(pdf.blob);
    const download = () => {
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = pdf.fileName;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
    };
    try {
        if (tab && !tab.closed) tab.location.href = url;
        else download();
    } catch {
        tab?.close();
        download();
    } finally {
        // Give the viewer/download time to consume the bytes; never revoke in the click tick.
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
}
