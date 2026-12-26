import { Text } from '@react-email/components';
import { AgreementNotice, type AgreementNoticeProps } from './agreement-notice.js';

/** Props of the agreement confirmation: the shared notice plus free items and terms. */
export interface AgreementConfirmedProps extends Omit<AgreementNoticeProps, 'children'> {
    readonly itemsIntro: string;
    /** Staff's free text (D40), shown as written in every locale. React escapes it. */
    readonly items: readonly string[];
    /** Price, payment method and, for MANUAL, the next installment's dates. */
    readonly terms: readonly string[];
}

/** Confirms an activated commercial agreement with everything that was negotiated. */
export function AgreementConfirmed({
    itemsIntro,
    items,
    terms,
    ...notice
}: AgreementConfirmedProps) {
    return (
        <AgreementNotice {...notice}>
            {items.length > 0 ? <Text>{itemsIntro}</Text> : null}
            {items.map((item, position) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: staff items may repeat and never reorder
                <Text key={`${position}:${item}`}>• {item}</Text>
            ))}
            {terms.map((term) => (
                <Text key={term}>{term}</Text>
            ))}
        </AgreementNotice>
    );
}
