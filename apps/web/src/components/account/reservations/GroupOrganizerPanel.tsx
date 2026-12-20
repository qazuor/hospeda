/**
 * @file GroupOrganizerPanel.tsx
 * @description What the ORGANIZER of a named group sees under their reservation row in
 * "Mi cuenta -> Reservas" (HOS-2277): the names of the members who confirmed, "Compartir
 * link" (Web Share API with a copy fallback) and "Cerrar link".
 *
 * Member names are the profile names people gave and are rendered as text. No QR and no
 * pass exist (owner decision D3): the link only lets friends confirm they are coming. The
 * link is offered while the reservation is confirmed and the link is open.
 *
 * @module components/account/reservations/GroupOrganizerPanel
 */

import { useState } from 'react';
import { Alert, Button, CopyField } from '@/components/account/ui';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { closeGroupLink } from '@/lib/venue-reservations/group-api';
import { groupInviteUrl, hasOpenInvite, memberNames } from '@/lib/venue-reservations/group-view';
import type { GuestReservationGroup } from '@/lib/venue-reservations/reservation-view';

/** Props of {@link GroupOrganizerPanel}. */
export interface GroupOrganizerPanelProps {
    readonly locale: SupportedLocale;
    readonly reservationId: string;
    readonly group: GuestReservationGroup;
    /** Called after the API closed the link, so the list can repaint the row. */
    readonly onLinkClosed: (params: { readonly reservationId: string }) => void;
}

type Notice = { readonly tone: 'success' | 'danger'; readonly text: string };

/**
 * The organizer's group controls.
 *
 * @param props - See {@link GroupOrganizerPanelProps}.
 */
export function GroupOrganizerPanel({
    locale,
    reservationId,
    group,
    onLinkClosed
}: GroupOrganizerPanelProps) {
    const { t, tPlural } = createTranslations(locale);
    const [notice, setNotice] = useState<Notice | null>(null);
    const [manualUrl, setManualUrl] = useState<string | null>(null);
    const [closing, setClosing] = useState(false);
    const names = memberNames({ members: group.members });
    // Names can repeat: the key counts the earlier rows with the same name.
    const keyedNames = names.map((name, position) => ({
        name,
        key: `${name}#${names.slice(0, position).filter((other) => other === name).length}`
    }));
    const open = hasOpenInvite({ group });

    const handleShare = async () => {
        if (!group.inviteToken) return;
        const url = groupInviteUrl({ origin: window.location.origin, token: group.inviteToken });
        setNotice(null);
        if (typeof navigator.share === 'function') {
            try {
                await navigator.share({
                    title: group.name,
                    text: t('account.venueReservations.group.shareText', undefined, {
                        name: group.name
                    }),
                    url
                });
            } catch {
                // The user dismissed the share sheet: nothing to report.
            }
            return;
        }
        try {
            await navigator.clipboard.writeText(url);
            setNotice({ tone: 'success', text: t('account.venueReservations.group.copied') });
        } catch {
            setManualUrl(url);
        }
    };

    const handleClose = async () => {
        setClosing(true);
        setNotice(null);
        const result = await closeGroupLink({ reservationId });
        setClosing(false);
        if (result.ok) {
            setManualUrl(null);
            onLinkClosed({ reservationId });
            setNotice({ tone: 'success', text: t('account.venueReservations.group.closedNow') });
            return;
        }
        setNotice({
            tone: 'danger',
            text: translateApiError({
                error: result.error,
                locale,
                fallback: t('account.venueReservations.group.closeFailed')
            })
        });
    };

    return (
        <div data-testid="group-organizer-panel">
            <p>
                <strong>{group.name}</strong>
                {' · '}
                {names.length > 0
                    ? tPlural('account.venueReservations.group.members', names.length)
                    : t('account.venueReservations.group.noMembers')}
            </p>
            {names.length > 0 && (
                <ul aria-label={t('account.venueReservations.group.membersLabel')}>
                    {keyedNames.map(({ key, name }) => (
                        <li key={key}>{name}</li>
                    ))}
                </ul>
            )}
            {open ? (
                <p>
                    <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleShare()}
                    >
                        {t('account.venueReservations.group.share')}
                    </Button>{' '}
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={closing}
                        onClick={() => void handleClose()}
                    >
                        {t('account.venueReservations.group.closeLink')}
                    </Button>
                </p>
            ) : (
                group.linkClosed && <p>{t('account.venueReservations.group.linkClosed')}</p>
            )}
            {manualUrl && (
                <CopyField
                    label={t('account.venueReservations.group.linkLabel')}
                    value={manualUrl}
                    locale={locale}
                />
            )}
            <div
                role="status"
                aria-live="polite"
            >
                {notice && (
                    <Alert
                        tone={notice.tone}
                        locale={locale}
                    >
                        {notice.text}
                    </Alert>
                )}
            </div>
        </div>
    );
}
