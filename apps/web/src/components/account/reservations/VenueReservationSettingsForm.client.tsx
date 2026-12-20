/**
 * @file VenueReservationSettingsForm.client.tsx
 * @description The capacity form of the venue editor's "Reservas" section
 * (HOS-2275): ONE number, the people the venue can host per night, and a switch
 * that pauses new requests.
 *
 * The section saves itself through `PUT .../reservation-settings` (it owns its
 * endpoint, like the agenda), so the page shows its own save button instead of
 * the editor bar. When the owner's plan does not include reservations the form
 * is replaced by the standard locked state with the plan that unlocks it, and
 * the stored values stay readable: the API rejects the write with
 * `403 ENTITLEMENT_REQUIRED`, which this form also handles.
 *
 * @module components/account/reservations/VenueReservationSettingsForm
 */

import { VENUE_RESERVATION_CAPACITY_MAX, VENUE_RESERVATION_CAPACITY_MIN } from '@repo/schemas';
import { type FormEvent, useEffect, useState } from 'react';
import {
    Alert,
    Button,
    Field,
    LinkButton,
    LockedState,
    Switch,
    TextInput
} from '@/components/account/ui';
import { translateApiError } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import {
    getReservationSettings,
    putReservationSettings
} from '@/lib/venue-reservations/reservations-api';

/** Props of {@link VenueReservationSettingsForm}. */
export interface VenueReservationSettingsFormProps {
    /** Venue listing id. */
    readonly venueId: string;
    /** Active locale. */
    readonly locale: SupportedLocale;
    /** `locked` when the owner's plan lacks `venue_reservations`. */
    readonly sectionState: 'available' | 'locked';
    /** Cheapest plan that includes reservations, or `null` while no plan does. */
    readonly upsellPlanName: string | null;
    /** Where the owner answers the requests of this venue. */
    readonly panelHref: string;
}

type Status = 'loading' | 'ready' | 'saving' | 'saved' | 'error';

/**
 * Capacity and on/off switch of the venue's reservations.
 *
 * @param props - See {@link VenueReservationSettingsFormProps}.
 */
export function VenueReservationSettingsForm({
    venueId,
    locale,
    sectionState,
    upsellPlanName,
    panelHref
}: VenueReservationSettingsFormProps) {
    const { t } = createTranslations(locale);
    const [capacity, setCapacity] = useState('');
    const [enabled, setEnabled] = useState(true);
    const [status, setStatus] = useState<Status>('loading');
    const [message, setMessage] = useState<string | null>(null);
    const [fieldError, setFieldError] = useState<string | null>(null);
    const [lockedByApi, setLockedByApi] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await getReservationSettings({ venueId });
            if (cancelled) return;
            if (!result.ok) {
                setMessage(t('venue.reservations.settings.loadFailed'));
                setStatus('error');
                return;
            }
            if (result.data.settings) {
                setCapacity(String(result.data.settings.totalCapacity));
                setEnabled(result.data.settings.isEnabled);
            }
            setStatus('ready');
        })();
        return () => {
            cancelled = true;
        };
    }, [venueId, t]);

    const locked = sectionState === 'locked' || lockedByApi;

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (locked || status === 'saving') return;
        const value = Number(capacity);
        if (
            !Number.isInteger(value) ||
            value < VENUE_RESERVATION_CAPACITY_MIN ||
            value > VENUE_RESERVATION_CAPACITY_MAX
        ) {
            setFieldError(t('venue.reservations.settings.capacityInvalid'));
            return;
        }
        setFieldError(null);
        setMessage(null);
        setStatus('saving');
        const result = await putReservationSettings({
            venueId,
            totalCapacity: value,
            isEnabled: enabled
        });
        if (result.ok) {
            setStatus('saved');
            setMessage(t('venue.reservations.settings.saved'));
            return;
        }
        setStatus('ready');
        if (result.error.status === 403 && result.error.code === 'ENTITLEMENT_REQUIRED') {
            setLockedByApi(true);
            return;
        }
        setMessage(
            translateApiError({
                error: result.error,
                locale,
                fallback: t('venue.reservations.settings.saveFailed')
            })
        );
    };

    if (locked) {
        return (
            <div data-testid="reservations-settings-locked">
                <LockedState
                    locale={locale}
                    reason={{
                        kind: 'plan',
                        feature: t('venue.reservations.settings.title'),
                        description: upsellPlanName
                            ? t('venue.reservations.settings.lockedMessage', undefined, {
                                  plan: upsellPlanName
                              })
                            : t('venue.reservations.settings.lockedMessageNoPlan'),
                        plans: upsellPlanName ? [{ name: upsellPlanName }] : [],
                        plansHref: buildUrl({ locale, path: PRICING_PAGE_PATH_BY_AUDIENCE.venue })
                    }}
                />
                <p>
                    <LinkButton
                        href={panelHref}
                        variant="secondary"
                    >
                        {t('venue.reservations.settings.openPanel')}
                    </LinkButton>
                </p>
            </div>
        );
    }

    return (
        <form
            onSubmit={handleSubmit}
            noValidate
        >
            <h2>{t('venue.reservations.settings.title')}</h2>
            <p>{t('venue.reservations.settings.description')}</p>

            <div>
                <Switch
                    aria-label={t('venue.reservations.settings.enabled')}
                    checked={enabled}
                    onCheckedChange={setEnabled}
                    disabled={status === 'loading' || status === 'saving'}
                />
                <span aria-hidden="true">{t('venue.reservations.settings.enabled')}</span>
            </div>

            <Field
                label={t('venue.reservations.settings.capacity')}
                locale={locale}
                hint={t('venue.reservations.settings.capacityHint')}
                error={fieldError ?? undefined}
                required
            >
                <TextInput
                    type="number"
                    inputMode="numeric"
                    min={VENUE_RESERVATION_CAPACITY_MIN}
                    max={VENUE_RESERVATION_CAPACITY_MAX}
                    value={capacity}
                    disabled={status === 'loading'}
                    onChange={(event) => setCapacity(event.target.value)}
                />
            </Field>

            <div
                role="status"
                aria-live="polite"
            >
                {message && (
                    <Alert
                        tone={status === 'saved' ? 'success' : 'danger'}
                        locale={locale}
                    >
                        {message}
                    </Alert>
                )}
            </div>

            <p>
                <Button
                    type="submit"
                    loading={status === 'saving'}
                    disabled={status === 'loading'}
                >
                    {status === 'saving'
                        ? t('venue.reservations.settings.saving')
                        : t('venue.reservations.settings.save')}
                </Button>{' '}
                <LinkButton
                    href={panelHref}
                    variant="secondary"
                >
                    {t('venue.reservations.settings.openPanel')}
                </LinkButton>
            </p>
        </form>
    );
}
