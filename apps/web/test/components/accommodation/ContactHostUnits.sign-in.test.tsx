/**
 * HOS-55 (US-10): signing in from the contact panel of a complex to see its WhatsApp brings the
 * visitor back to what they had chosen and written.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingContactPanel } from '@/components/listing/contact/ListingContactPanel.client';
import { createTranslations } from '@/lib/i18n';
import { PENDING_ACTION_STORAGE_KEY, PENDING_ACTION_TTL_MS } from '@/lib/pending-action';
import { props } from '../listing/listing-contact-panel-fixture';
import {
    CORAL,
    CORAL_TEXT,
    choose,
    chosenText,
    DORM,
    guestsOf,
    messageOf,
    openWith,
    type Panel,
    TWO_CORAL,
    units,
    write
} from './contact-host-units-fixture';

const { session, conversation, whatsapp } = vi.hoisted(() => ({
    session: { user: null as { id: string; name: string } | null },
    conversation: { conversationId: null as string | null },
    whatsapp: { current: { status: 'guest' } as { status: string; number?: string } }
}));
vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/use-account-permissions', () => ({ useAccountPermissions: () => session }));
vi.mock('@/hooks/use-listing-whatsapp', () => ({ useListingWhatsapp: () => whatsapp.current }));
vi.mock('@/store/accommodation-conversation-store', () => ({
    useAccommodationConversation: () => conversation
}));

const { t } = createTranslations('es');

beforeEach(() => {
    session.user = null;
    conversation.conversationId = null;
    whatsapp.current = { status: 'guest' };
    sessionStorage.clear();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('signing in to see the WhatsApp of a complex (AC-10.8)', () => {
    type Listing = Partial<Parameters<typeof ListingContactPanel>[0]>;
    const renderPanel = (listing: Listing = {}) =>
        render(
            <ListingContactPanel
                {...props}
                units={units}
                hasWhatsapp
                {...listing}
            />
        );

    /** Follows the sign-in link, and leaves the page. */
    function leave(panel: Panel, unmount: () => void, init = {}) {
        const link = panel.getByRole('link', {
            name: t('accommodations.detail.whatsapp.signInCta')
        });
        link.addEventListener('click', (event) => event.preventDefault());
        fireEvent.click(link, init);
        expect(link).toHaveAttribute('href', props.whatsappSignInHref);
        unmount();
    }
    /** Comes back with a session. */
    function comeBack(listing?: Listing) {
        session.user = { id: 'u', name: 'Ana' };
        whatsapp.current = { status: 'ready', number: '+5493442123456' };
        return renderPanel(listing);
    }
    const panel = () => within(screen.getByRole('dialog'));
    const whatsappText = () =>
        new URL(
            panel().getByRole('link', { name: 'Consultar por WhatsApp' }).getAttribute('href') ?? ''
        ).searchParams.get('text');

    it('comes back to the same units and people, once', () => {
        const { unmount } = renderPanel();
        leave(openWith({ guests: 8, items: TWO_CORAL }), unmount);

        const back = comeBack();

        expect(chosenText(panel())).toBe(CORAL_TEXT);
        expect(guestsOf(panel())).toHaveValue(8);
        expect(messageOf(panel())).toHaveValue(
            `Hola, somos 8. Quiero consultar por ${CORAL_TEXT}. ¿Tienen lugar?`
        );
        expect(whatsappText()).toContain(CORAL_TEXT);
        expect(sessionStorage.getItem(PENDING_ACTION_STORAGE_KEY)).toBeNull();

        // The people came from the page, so they still go with their opening.
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(guestsOf(openWith({ items: [{ groupId: CORAL, count: 1 }] }))).toHaveValue(null);
        back.unmount();
        renderPanel();
        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('comes back to the text the visitor wrote, even with a conversation open', () => {
        const { unmount } = renderPanel();
        const first = openWith({ guests: 8, items: TWO_CORAL });
        write(first, 'Mi consulta');
        leave(first, unmount);
        conversation.conversationId = 'thread-1';

        comeBack();

        expect(messageOf(panel())).toHaveValue('Mi consulta');
        expect(panel().queryByText(/Cambiaste lo que elegiste/)).toBeNull();
        choose(panel(), DORM);
        expect(messageOf(panel())).toHaveValue('Mi consulta');
        // The line to add says what is chosen now, so nothing else has to point at it.
        expect(panel().getByText(/Vamos a sumar al final: 8 camas/)).toBeVisible();
        expect(panel().queryByText(/Cambiaste lo que elegiste/)).toBeNull();
    });

    it('asks about the whole place when the unit is gone, and points at the text', () => {
        const { unmount } = renderPanel();
        const first = openWith({ guests: 8, items: TWO_CORAL });
        write(first, 'Por la Coral');
        leave(first, unmount);

        comeBack({ units: { ...units, groups: units.groups.slice(1) } });

        expect(chosenText(panel())).toBe('Todavía no sé');
        expect(messageOf(panel())).toHaveValue('Por la Coral');
        expect(panel().getByText(/Cambiaste lo que elegiste/)).toBeVisible();
    });

    it.each<[string, () => void, Listing?]>([
        [
            'it took too long',
            () => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + PENDING_ACTION_TTL_MS + 1)
        ],
        [
            'it is another listing',
            () => undefined,
            { accommodation: { ...props.accommodation, id: CORAL } }
        ],
        [
            'what is stored makes no sense',
            () => {
                const stored = JSON.parse(sessionStorage.getItem(PENDING_ACTION_STORAGE_KEY) ?? '');
                stored.action.inquiry.items = [{ groupId: CORAL, count: -1 }];
                sessionStorage.setItem(PENDING_ACTION_STORAGE_KEY, JSON.stringify(stored));
            }
        ],
        ['the listing is a common one now', () => undefined, { units: undefined }]
    ])('stays closed when %s', (_reason, change, listing) => {
        const { unmount } = renderPanel();
        leave(openWith({ guests: 8, items: TWO_CORAL }), unmount);
        expect(sessionStorage.getItem(PENDING_ACTION_STORAGE_KEY)).not.toBeNull();
        change();

        comeBack(listing);

        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('works as before when the browser blocks the storage', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        const { unmount } = renderPanel();
        leave(openWith({ guests: 8, items: TWO_CORAL }), unmount);

        comeBack();

        expect(screen.queryByRole('dialog')).toBeNull();
    });

    it.each<[string, Listing, object]>([
        ['a common listing', { units: undefined }, {}],
        ['an untouched inquiry', {}, {}],
        ['a link opened in a new tab', {}, { ctrlKey: true }]
    ])('keeps nothing for %s', (reason, listing, init) => {
        const { unmount } = renderPanel(listing);
        const first = openWith(reason.includes('tab') ? { items: TWO_CORAL } : undefined);
        if (listing.units === undefined && 'units' in listing) write(first, 'Mi consulta');

        leave(first, unmount, init);

        expect(sessionStorage.getItem(PENDING_ACTION_STORAGE_KEY)).toBeNull();
    });
});
