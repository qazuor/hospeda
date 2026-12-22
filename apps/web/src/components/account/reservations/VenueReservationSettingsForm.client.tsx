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
import { type FormEvent, useEffect, useMemo, useState } from 'react';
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
    /**
     * HOS-2277: `locked` when the owner's plan lacks the group reservations key (the
     * `birthday` section is not `available`); the switch is then shown disabled with the
     * upsell. Optional so a caller that predates groups keeps working (`locked`).
     */
    readonly groupsState?: 'available' | 'locked';
    /** Cheapest plan that includes group reservations, or `null` while no plan does. */
    readonly groupsUpsellPlanName?: string | null;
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
    panelHref,
    groupsState = 'locked',
    groupsUpsellPlanName = null
}: VenueReservationSettingsFormProps) {
    const { t } = useMemo(() => createTranslations(locale), [locale]);
    const [capacity, setCapacity] = useState('');
    const [enabled, setEnabled] = useState(true);
    const [status, setStatus] = useState<Status>('loading');
    /** The banner text with its own tone, so a later status change cannot recolor a saved notice. */
    const [notice, setNotice] = useState<{ text: string; tone: 'success' | 'danger' } | null>(null);
    const setMessage = (text: string | null, tone: 'success' | 'danger' = 'danger') =>
        setNotice(text === null ? null : { text, tone });
    const [fieldError, setFieldError] = useState<string | null>(null);
    const [lockedByApi, setLockedByApi] = useState(false);
    const [allowsGroups, setAllowsGroups] = useState(false);
    /** What the venue had stored, to know whether a locked venue has something to turn off. */
    const [storedAllowsGroups, setStoredAllowsGroups] = useState(false);
    const [groupsLockedByApi, setGroupsLockedByApi] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await getReservationSettings({ venueId });
            if (cancelled) return;
            if (!result.ok) {
                setNotice({ text: t('venue.reservations.settings.loadFailed'), tone: 'danger' });
                setStatus('error');
                return;
            }
            if (result.data.settings) {
                setCapacity(String(result.data.settings.totalCapacity));
                setEnabled(result.data.settings.isEnabled);
                setAllowsGroups(result.data.settings.allowsGroups === true);
                setStoredAllowsGroups(result.data.settings.allowsGroups === true);
            }
            setStatus('ready');
        })();
        return () => {
            cancelled = true;
        };
    }, [venueId, t]);

    const locked = sectionState === 'locked' || lockedByApi;
    const groupsLocked = groupsState === 'locked' || groupsLockedByApi;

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
            isEnabled: enabled,
            // Turning groups OFF is always allowed, so a downgraded venue that still has them
            // on can send `false`; a locked venue with nothing stored sends no value at all.
            ...(groupsLocked && !storedAllowsGroups ? {} : { allowsGroups })
        });
        if (result.ok) {
            setStatus('saved');
            setMessage(t('venue.reservations.settings.saved'), 'success');
            return;
        }
        setStatus('ready');
        if (result.error.status === 403 && result.error.code === 'ENTITLEMENT_REQUIRED') {
            if (allowsGroups) {
                // The reservations key is fine; it is the group key that is missing.
                setGroupsLockedByApi(true);
                setAllowsGroups(false);
                setMessage(t('venue.group.settings.lockedMessageNoPlan'));
                return;
            }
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

            <div data-testid="reservations-allows-groups">
                <Switch
                    aria-label={t('venue.group.settings.allowsGroups')}
                    checked={allowsGroups}
                    onCheckedChange={setAllowsGroups}
                    disabled={
                        status === 'loading' ||
                        status === 'saving' ||
                        (groupsLocked && !allowsGroups)
                    }
                />
                <span aria-hidden="true">{t('venue.group.settings.allowsGroups')}</span>
                <p>
                    {groupsLocked
                        ? groupsUpsellPlanName
                            ? t('venue.group.settings.lockedMessage', undefined, {
                                  plan: groupsUpsellPlanName
                              })
                            : t('venue.group.settings.lockedMessageNoPlan')
                        : t('venue.group.settings.allowsGroupsHint')}
                </p>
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
                {notice && (
                    <Alert
                        tone={notice.tone}
                        locale={locale}
                    >
                        {notice.text}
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
