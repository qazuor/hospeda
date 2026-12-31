import { AgreementNotice, type AgreementNoticeProps } from './agreement-notice.js';

/** Props of the notice that an offered agreement can now be activated (AC-21.4). */
export type AgreementReadyProps = Omit<AgreementNoticeProps, 'children' | 'lines'>;

/**
 * Tells the customer that the titles holding their offer back are gone. It states no price and
 * implies no charge or acceptance; its button opens My account and carries no token.
 */
export function AgreementReady(props: AgreementReadyProps) {
    return (
        <AgreementNotice
            {...props}
            lines={[]}
        />
    );
}
