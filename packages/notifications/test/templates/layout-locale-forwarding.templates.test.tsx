/**
 * HOS-3196: a localized mail passes its locale to the shared layout, so the footer (help,
 * security note, «Recibís este correo…», badges) is written in the mail's language instead of
 * Spanish. A mail with no locale keeps the Spanish footer.
 *
 * @module test/templates/layout-locale-forwarding.templates.test
 */

import { renderEmailBodies } from '@repo/email';
import { describe, expect, it } from 'vitest';
import { VenueEventChanged } from '../../src/templates/venue-events/VenueEventChanged';
import { VenueEventReminder } from '../../src/templates/venue-events/VenueEventReminder';
import { VenueNewEventsDigest } from '../../src/templates/venue-events/VenueNewEventsDigest';
import { VenueGuestListNotice } from '../../src/templates/venue-guest-list/venue-guest-list-notice';

const SPANISH_FOOTER = 'Recibís este correo porque tenés una cuenta en Hospeda.';
const ENGLISH_FOOTER = 'You receive this email because you have an account on Hospeda.';
const PORTUGUESE_FOOTER = 'Você recebe este e-mail porque tem uma conta na Hospeda.';

const reminder = (locale?: 'es' | 'en' | 'pt') => (
    <VenueEventReminder
        {...(locale ? { locale } : {})}
        preview="p"
        heading="h"
        body="b"
        whenLine="w"
        cta="c"
        ctaUrl="https://hospeda.test/x"
        ticketCta="t"
        ticketUrl={null}
        unsubscribe="u"
        unsubscribeUrl="https://hospeda.test/u"
        footer="f"
    />
);

async function html(react: React.ReactElement): Promise<string> {
    const { html: out } = await renderEmailBodies({
        react,
        attribution: { medium: 'transactional', templateKey: 'test.layout-locale' }
    });
    return out;
}

describe('layout locale forwarding', () => {
    it('keeps the Spanish footer when the mail declares no locale', async () => {
        expect(await html(reminder())).toContain(SPANISH_FOOTER);
    });

    it.each([
        ['en', ENGLISH_FOOTER],
        ['pt', PORTUGUESE_FOOTER]
    ] as const)('writes the venue event reminder footer in %s', async (locale, footer) => {
        const out = await html(reminder(locale));

        expect(out).toContain(footer);
        expect(out).not.toContain(SPANISH_FOOTER);
        expect(out).not.toContain('Soporte local en español');
    });

    it('forwards the locale from the other venue mails', async () => {
        const mails = [
            <VenueEventChanged
                key="changed"
                locale="en"
                preview="p"
                heading="h"
                paragraphs={['a']}
                cta="c"
                ctaUrl="https://hospeda.test/x"
                rearm="r"
                rearmUrl={null}
                unsubscribe="u"
                unsubscribeUrl="https://hospeda.test/u"
                footer="f"
            />,
            <VenueNewEventsDigest
                key="digest"
                locale="en"
                preview="p"
                heading="h"
                intro="i"
                manage="m"
                manageUrl="https://hospeda.test/m"
                footer="f"
                venues={[]}
            />,
            <VenueGuestListNotice
                key="guest"
                locale="en"
                preview="p"
                heading="h"
                paragraphs={['a']}
                cta="c"
                ctaUrl="https://hospeda.test/x"
            />
        ];
        for (const mail of mails) {
            const out = await html(mail);
            expect(out).toContain(ENGLISH_FOOTER);
        }
    });
});
