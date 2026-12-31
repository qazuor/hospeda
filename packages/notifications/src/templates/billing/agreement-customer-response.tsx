import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Fragment } from 'react';
import { Heading } from '../components/heading.js';

/** Props of the staff notices about a customer's answer to an agreement proposal. */
export interface AgreementCustomerResponseProps {
    readonly locale: 'es' | 'en' | 'pt';
    readonly subject: string;
    readonly paragraphs: readonly string[];
    readonly actionLabel: string;
    /** Absent when the panel URL is not configured: the notice carries no button. */
    readonly panelHref?: string | undefined;
}

/** Staff-only response notice; React renders the customer's message as literal text. */
export function AgreementCustomerResponse(props: AgreementCustomerResponseProps) {
    return (
        <EmailLayout
            variant="staff"
            previewText={props.subject}
        >
            <Heading>{props.subject}</Heading>
            {props.paragraphs.map((paragraph) => (
                <Text key={paragraph}>
                    {paragraph.split(/\r?\n/).map((line, position) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: fixed text, lines may repeat
                        <Fragment key={`${position}:${line}`}>
                            {position > 0 ? <br /> : null}
                            {line}
                        </Fragment>
                    ))}
                </Text>
            ))}
            {props.panelHref ? <Button href={props.panelHref}>{props.actionLabel}</Button> : null}
        </EmailLayout>
    );
}
