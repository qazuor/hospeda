import { Link, Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy of a mail about an account created for a customer (HOS-354 §6.7). */
export interface AccountClaimNoticeProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    /** Names of the listings the mail talks about. */
    readonly listingNames: readonly string[];
    readonly cta: { readonly label: string; readonly href: string };
    /** The way out for somebody who never asked for the account. */
    readonly reject: { readonly label: string; readonly href: string } | null;
    readonly locale: 'es' | 'en' | 'pt';
    /** False when an agreement mail reaches somebody who cannot enter the account yet (AC-18.10). */
    readonly showAccountLinks?: boolean;
}

/** The claim link for the customer, or a notice for the operator who created the account. */
export function AccountClaimNotice({
    preview,
    heading,
    paragraphs,
    listingNames,
    cta,
    reject,
    locale,
    showAccountLinks = true
}: AccountClaimNoticeProps) {
    const [intro, ...rest] = paragraphs;
    return (
        <EmailLayout
            locale={locale}
            variant="user"
            previewText={preview}
            footerLink={showAccountLinks ? 'preferences' : 'none'}
        >
            <Heading>{heading}</Heading>
            <Text>{intro}</Text>
            {[...new Set(listingNames)].map((name) => (
                <Text key={name}>• {name}</Text>
            ))}
            {rest.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
            <Button href={cta.href}>{cta.label}</Button>
            {reject && (
                <Text>
                    <Link href={reject.href}>{reject.label}</Link>
                </Text>
            )}
        </EmailLayout>
    );
}
