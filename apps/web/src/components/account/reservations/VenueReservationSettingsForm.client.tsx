/**
 * @file VenueReservationSettingsForm.client.tsx
 * @description The capacity form of the venue editor's "Reservas" section
 * (HOS-2275): ONE number, the people the venue can host per night, and a switch
 * that pauses new requests.
 *
 * The section saves through `PUT .../reservation-settings` (it owns its
 * endpoint, like the agenda) and reports to the editor's save bar and chip. When the owner's plan does not include reservations the form
 * is replaced by the standard locked state with the plan that unlocks it, and
 * the stored values stay readable: the API rejects the write with
 * `403 ENTITLEMENT_REQUIRED`, which this form also handles.
 *
 * @module components/account/reservations/VenueReservationSettingsForm
 */

import { VENUE_RESERVATION_CAPACITY_MAX, VENUE_RESERVATION_CAPACITY_MIN } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { EditorSaveBar } from '@/components/account/editor-shell/EditorSaveBar';
import { EditorSection } from '@/components/account/editor-shell/EditorSection';
import { Alert, Field, LinkButton, LockedState, Switch, TextInput } from '@/components/account/ui';
import type { SaveOutcome } from '@/components/account/ui/use-save-bar';
import { translateApiError } from '@/lib/api-errors';
import { sectionHelpId } from '@/lib/help/section-help-id';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import {
    getReservationSettings,
    putReservationSettings
} from '@/lib/venue-reservations/reservations-api';
import styles from './VenueSectionForm.module.css';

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

type Status = 'loading' | 'ready' | 'error';

/** The values the form edits, compared against the last stored ones. */
interface SettingsValues {
    readonly capacity: string;
    readonly enabled: boolean;
    readonly allowsGroups: boolean;
}

const EMPTY_VALUES: SettingsValues = { capacity: '', enabled: true, allowsGroups: false };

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
    const [values, setValues] = useState<SettingsValues>(EMPTY_VALUES);
    /** What the venue has stored; the form is dirty while it differs. */
    const [stored, setStored] = useState<SettingsValues>(EMPTY_VALUES);
    const [status, setStatus] = useState<Status>('loading');
    const [fieldError, setFieldError] = useState<string | null>(null);
    const [lockedByApi, setLockedByApi] = useState(false);
    const [groupsLockedByApi, setGroupsLockedByApi] = useState(false);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            const result = await getReservationSettings({ venueId });
            if (cancelled) return;
            if (!result.ok) {
                setStatus('error');
                return;
            }
            if (result.data.settings) {
                const next: SettingsValues = {
                    capacity: String(result.data.settings.totalCapacity),
                    enabled: result.data.settings.isEnabled,
                    allowsGroups: result.data.settings.allowsGroups === true
                };
                setValues(next);
                setStored(next);
            }
            setStatus('ready');
        })();
        return () => {
            cancelled = true;
        };
    }, [venueId]);

    const { capacity, enabled, allowsGroups } = values;
    const locked = sectionState === 'locked' || lockedByApi;
    const groupsLocked = groupsState === 'locked' || groupsLockedByApi;
    const isDirty =
        capacity !== stored.capacity ||
        enabled !== stored.enabled ||
        allowsGroups !== stored.allowsGroups;

    const update = (patch: Partial<SettingsValues>) =>
        setValues((current) => ({ ...current, ...patch }));

    const save = async (): Promise<SaveOutcome> => {
        const value = Number(capacity);
        if (
            !Number.isInteger(value) ||
            value < VENUE_RESERVATION_CAPACITY_MIN ||
            value > VENUE_RESERVATION_CAPACITY_MAX
        ) {
            const message = t('venue.reservations.settings.capacityInvalid');
            setFieldError(message);
            return { ok: false, message };
        }
        setFieldError(null);
        const result = await putReservationSettings({
            venueId,
            totalCapacity: value,
            isEnabled: enabled,
            // Turning groups OFF is always allowed, so a downgraded venue that still has them
            // on can send `false`; a locked venue with nothing stored sends no value at all.
            ...(groupsLocked && !stored.allowsGroups ? {} : { allowsGroups })
        });
        if (result.ok) {
            setStored(values);
            return { ok: true };
        }
        if (result.error.status === 403 && result.error.code === 'ENTITLEMENT_REQUIRED') {
            if (allowsGroups) {
                // The reservations key is fine; it is the group key that is missing.
                setGroupsLockedByApi(true);
                update({ allowsGroups: false });
                return { ok: false, message: t('venue.group.settings.lockedMessageNoPlan') };
            }
            setLockedByApi(true);
            return { ok: false };
        }
        return {
            ok: false,
            message: translateApiError({
                error: result.error,
                locale,
                fallback: t('venue.reservations.settings.saveFailed')
            })
        };
    };

    const discard = () => {
        setValues(stored);
        setFieldError(null);
    };

    if (locked) {
        return (
            <EditorSection
                locale={locale}
                title={t('venue.reservations.settings.title')}
                helpId={sectionHelpId({ vertical: 'venue', slug: 'reservas' })}
            >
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
                            plansHref: buildUrl({
                                locale,
                                path: PRICING_PAGE_PATH_BY_AUDIENCE.venue
                            }),
                            secondaryAction: {
                                href: panelHref,
                                label: t('venue.reservations.settings.openPanel')
                            }
                        }}
                    />
                </div>
            </EditorSection>
        );
    }

    const loading = status === 'loading';

    return (
        <EditorSection
            locale={locale}
            title={t('venue.reservations.settings.title')}
            helpId={sectionHelpId({ vertical: 'venue', slug: 'reservas' })}
        >
            <form
                className={styles.form}
                onSubmit={(event) => event.preventDefault()}
                noValidate
            >
                <p className={styles.intro}>{t('venue.reservations.settings.description')}</p>

                {status === 'error' ? (
                    <Alert
                        tone="danger"
                        locale={locale}
                    >
                        {t('venue.reservations.settings.loadFailed')}
                    </Alert>
                ) : null}

                <div className={styles.switchRow}>
                    <Switch
                        aria-label={t('venue.reservations.settings.enabled')}
                        checked={enabled}
                        onCheckedChange={(next) => update({ enabled: next })}
                        disabled={loading}
                    />
                    <span aria-hidden="true">{t('venue.reservations.settings.enabled')}</span>
                </div>

                <div
                    className={styles.switchRow}
                    data-testid="reservations-allows-groups"
                >
                    <Switch
                        aria-label={t('venue.group.settings.allowsGroups')}
                        checked={allowsGroups}
                        onCheckedChange={(next) => update({ allowsGroups: next })}
                        disabled={loading || (groupsLocked && !allowsGroups)}
                    />
                    <span aria-hidden="true">{t('venue.group.settings.allowsGroups')}</span>
                    <p className={styles.help}>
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
                        disabled={loading}
                        onChange={(event) => update({ capacity: event.target.value })}
                    />
                </Field>

                <div className={styles.actions}>
                    <LinkButton
                        href={panelHref}
                        variant="secondary"
                    >
                        {t('venue.reservations.settings.openPanel')}
                    </LinkButton>
                </div>

                <EditorSaveBar
                    locale={locale}
                    isDirty={isDirty}
                    onSave={save}
                    onDiscard={discard}
                />
            </form>
        </EditorSection>
    );
}
