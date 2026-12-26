import { Text } from '@react-email/components';
import { Fragment } from 'react';
import { AgreementNotice, type AgreementNoticeProps } from './agreement-notice.js';

/** What one vertical of an agreement gained, already worded for the recipient. */
export interface AgreementFeaturesLine {
    readonly vertical: string;
    readonly additions: readonly string[];
}

/** Props of the mail that tells an agreement customer their plan gained features. */
export interface AgreementFeaturesAddedProps
    extends Omit<AgreementNoticeProps, 'children' | 'lines'> {
    readonly features: readonly AgreementFeaturesLine[];
    readonly samePrice: string;
}

/** Lists the new features per vertical and says the price is the same. It sells nothing. */
export function AgreementFeaturesAdded({
    features,
    samePrice,
    ...notice
}: AgreementFeaturesAddedProps) {
    return (
        <AgreementNotice
            {...notice}
            lines={[]}
        >
            {features.map((line) => (
                <Fragment key={line.vertical}>
                    <Text>
                        <strong>{line.vertical}</strong>
                    </Text>
                    {line.additions.map((addition) => (
                        <Text key={addition}>• {addition}</Text>
                    ))}
                </Fragment>
            ))}
            <Text>{samePrice}</Text>
        </AgreementNotice>
    );
}
