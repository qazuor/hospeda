import { AgreementNotice, type AgreementNoticeProps } from './agreement-notice.js';

/** Props of the notice that a consumed link authorized a payment (AC-4.8, D22). */
export type AgreementLinkUsedProps = Omit<AgreementNoticeProps, 'children' | 'lines'>;

/**
 * Tells the account owner that the link of their agreement was used to authorize a
 * payment. It never shows a token, a payer email or who paid, and it carries no
 * account action: it only informs, so the footer holds no link.
 */
export function AgreementLinkUsed(props: AgreementLinkUsedProps) {
    return (
        <AgreementNotice
            {...props}
            lines={[]}
            showAccountAction={false}
        />
    );
}
