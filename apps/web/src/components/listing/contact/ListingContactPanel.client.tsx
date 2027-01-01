import { INQUIRY_MAX_GUESTS } from '@repo/schemas';
import type { ComponentProps, MouseEvent } from 'react';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { ContactHost } from '@/components/accommodation/ContactHost.client';
import {
    ContactPanelDraftContext,
    emptyContactDraft,
    useContactSubmission
} from '@/components/accommodation/contact-panel-draft';
import { Dialog, DialogBody, DialogHeader } from '@/components/shared/ui/Dialog.client';
import { useListingConversationAction } from '@/hooks/use-listing-conversation-action';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { BuildInquiryMessageInput } from '@/lib/listing-contact/build-inquiry-message';
import {
    buildInquiryMessage,
    toInquiryFields,
    validateInquiryFields
} from '@/lib/listing-contact/build-inquiry-message';
import type { ListingContactPanelOpen } from '@/lib/listing-contact/listing-contact-events';
import { onListingContactPanelOpen } from '@/lib/listing-contact/listing-contact-events';
import type { ListingContactPrice } from '@/lib/listing-contact/listing-contact-price';
import {
    getListingContactAmountLabel,
    getListingContactPrice
} from '@/lib/listing-contact/listing-contact-price';
import { type PageUnitSearch, readPageUnitSearch } from '@/lib/units/page-unit-search';
import { savePendingUnitInquiry, takePendingUnitInquiry } from '@/lib/units/pending-unit-inquiry';
import type { RequestableUnits, UnitSuggestion } from '@/lib/units/requested-units-draft';
import {
    buildUnitOptions,
    GENERAL_INQUIRY,
    readUnitSuggestions,
    resolveUnitChoice,
    toRequestedUnits
} from '@/lib/units/requested-units-draft';
import { buildUnitInquiryAddition } from '@/lib/units/unit-inquiry-addition';
import { ExistingConversationLink } from './ExistingConversationLink';
import type { FieldControls, FieldValues } from './ListingContactFields';
import { emptyFields, fields, ListingContactFields, readGuests } from './ListingContactFields';
import styles from './ListingContactPanel.module.css';
import { ListingInquiryLayout } from './ListingInquiryLayout';
import { markListingContactPanelReady } from './listing-contact-readiness';
import { markTypedFields, NOTHING_TYPED, resolveOpeningFields } from './opening-fields';
import { RequestedUnitsField, UnitInquiryNotices } from './RequestedUnitsField';
import { useOpeningFocus } from './use-opening-focus';

/** The panel receives public listing data; the viewer's WhatsApp access resolves inside WhatsAppContact. */
export interface ListingContactPanelProps {
    readonly panelId: string;
    readonly accommodation: ComponentProps<typeof ContactHost>['accommodation'];
    readonly accommodationName: string;
    readonly ownerName: string;
    readonly price: ListingContactPrice;
    readonly hasWhatsapp: boolean;
    /** Sign-in URL returning to this page, shown to anonymous visitors in place of the number. */
    readonly whatsappSignInHref: string;
    readonly phone?: string | null;
    readonly email?: string | null;
    readonly capacity?: number | null;
    /** What can be asked about in a complex or hotel (HOS-55). Absent on a common listing. */
    readonly units?: RequestableUnits;
    readonly initialMessage?: string;
    readonly locale: SupportedLocale;
}

/** One sheet per listing, opened by the shared listing contact bus. */
export function ListingContactPanel(props: ListingContactPanelProps) {
    return (
        <ListingContactSheet
            key={props.accommodation.id}
            {...props}
        />
    );
}

function ListingContactSheet({
    panelId,
    ownerName,
    accommodation,
    accommodationName,
    price,
    hasWhatsapp,
    whatsappSignInHref,
    phone,
    email,
    capacity,
    units,
    initialMessage,
    locale
}: ListingContactPanelProps) {
    const [request, setRequest] = useState<ListingContactPanelOpen | null>(null);
    const { t } = createTranslations(locale);
    const action = useListingConversationAction({ accommodationId: accommodation.id, locale });
    const titleId = useId();
    const ownerFirstName = ownerName.trim().split(/\s+/)[0];
    const display = getListingContactPrice({ price, locale });
    const whatsappRef = useRef<HTMLElement>(null);
    const formRef = useRef<HTMLDivElement>(null);
    const controls = useRef<FieldControls>({});
    const [values, setValues] = useState(emptyFields);
    const [draft, setDraft] = useState(
        () => initialMessage ?? buildInquiryMessage({ locale }).message ?? ''
    );
    const [errors, setErrors] = useState<ReturnType<typeof validateInquiryFields>>();
    const [contactDraft, setContactDraft] = useState(emptyContactDraft);
    const draftRevision = useRef(0);
    const submission = useContactSubmission();
    const [messageEdited, setMessageEdited] = useState(false);
    const fieldId = useId();
    const [choice, setChoice] = useState(GENERAL_INQUIRY);
    const [suggestions, setSuggestions] = useState<readonly UnitSuggestion[]>([]);
    const [unitsUnavailable, setUnitsUnavailable] = useState(false);
    const unitsRef = useRef<HTMLSelectElement>(null);
    const typedFields = useRef(NOTHING_TYPED);
    /** What the page said the last time the panel opened. */
    const pageSearch = useRef<PageUnitSearch>({});
    const unitChoice = readUnitChoice({ next: values, nextChoice: choice });
    const unitsInWords = unitChoice?.chosen.items.length ? unitChoice.chosen.label : null;
    const isOverMaxGuests = Boolean(units) && (readGuests(values) ?? 0) > INQUIRY_MAX_GUESTS;
    // A thread already exists, but what was just chosen on the page still has to reach the host: the
    // server keeps the first inquiry's, so it goes at the end of a message that does not say it.
    const isFollowUp = Boolean(units && request?.units);
    const validValues: FieldValues = {
        checkIn: errors?.checkIn ? '' : values.checkIn,
        checkOut: errors?.checkOut ? '' : values.checkOut,
        guests: errors?.guests ? '' : values.guests
    };
    const messageAddition =
        unitChoice && isFollowUp && action.hasConversation
            ? buildUnitInquiryAddition({
                  checkIn: validValues.checkIn,
                  checkOut: validValues.checkOut,
                  guests: readGuests(validValues),
                  units: unitsInWords,
                  editedMessage: contactDraft.editedMessage,
                  locale
              })
            : undefined;
    // A change after the visitor wrote never touches their text: it is pointed out instead.
    const selection = JSON.stringify([values, unitChoice?.chosen.label]);
    const [writtenFor, setWrittenFor] = useState(selection);
    const isMessageOutdated =
        Boolean(units) &&
        !messageAddition &&
        contactDraft.editedMessage !== undefined &&
        writtenFor !== selection;
    // HOS-2534: the booking fields travel as columns only while they validate.
    const inquiry = unitChoice
        ? {
              ...toInquiryFields(isOverMaxGuests ? { ...validValues, guests: '' } : validValues),
              requestedUnits: toRequestedUnits(unitChoice.chosen)
          }
        : errors
          ? undefined
          : toInquiryFields(values);
    const guestLimit =
        !units && capacity && Number.isInteger(capacity) && capacity > 0 ? capacity : undefined;

    function close() {
        // Retire a displayed confirmation, not one that arrives while closed.
        if (submission.submitState.phase === 'success') {
            submission.setSubmitState({ phase: 'idle' });
        }
        setRequest(null);
    }

    /** The options for a party size, and the chosen one; nothing on a common listing. */
    function readUnitChoice({
        next,
        nextChoice
    }: {
        readonly next: FieldValues;
        readonly nextChoice: string;
    }) {
        if (!units) return undefined;
        const options = buildUnitOptions({
            units,
            guests: readGuests(next),
            suggestions,
            choice: nextChoice,
            locale
        });
        return { options, chosen: options.find(({ value }) => value === nextChoice) ?? options[0] };
    }

    const open = useEffectEvent((opening: ListingContactPanelOpen) => {
        setRequest(opening);
        if (!units) return;
        setSuggestions(readUnitSuggestions({ document }));
        const page = readPageUnitSearch({ root: document });
        // An opening that is about no unit brings what is set on the page, and chooses none.
        const opened = resolveOpeningFields({
            ...(opening.units ? { page: opening.units } : { page, previous: pageSearch.current }),
            typed: typedFields.current,
            values
        });
        pageSearch.current = page;
        // A unit that came from a card does not stay for a general opening; one picked by hand does.
        const kept = typedFields.current.units ? choice : GENERAL_INQUIRY;
        const requested = opening.units;
        const nextChoice = requested ? resolveUnitChoice({ units, requested }) : kept;
        if (requested || nextChoice !== choice) setUnitsUnavailable(false);
        else if (!opened) return;
        typedFields.current = opened?.typed ?? typedFields.current;
        applyFields({ next: opened?.fields ?? values, nextChoice });
    });

    function keepForSignIn(event: MouseEvent) {
        // A new tab does not get this one's storage.
        if (!unitChoice || event.metaKey || event.ctrlKey || event.shiftKey) return;
        const { editedMessage } = contactDraft;
        savePendingUnitInquiry({
            listingId: accommodation.id,
            inquiry: {
                origin: request?.origin ?? 'summary',
                values,
                typed: typedFields.current,
                items: [...unitChoice.chosen.items],
                ...(editedMessage === undefined
                    ? {}
                    : { written: { message: editedMessage, selection: writtenFor } })
            }
        });
    }

    /** Opens the panel as it was when the visitor left to sign in. */
    const resume = useEffectEvent(() => {
        const pending = units && takePendingUnitInquiry({ listingId: accommodation.id });
        if (!pending) return;
        const { origin, values: next, items, written } = pending;
        const requested = { guests: readGuests(next), items };
        setRequest({ origin, focus: 'whatsapp', units: requested });
        setSuggestions(readUnitSuggestions({ document }));
        typedFields.current = pending.typed;
        pageSearch.current = readPageUnitSearch({ root: document });
        applyFields({ next, nextChoice: resolveUnitChoice({ units, requested }) });
        if (!written) return;
        setContactDraft({ ...emptyContactDraft, editedMessage: written.message });
        setMessageEdited(true);
        setWrittenFor(written.selection);
    });

    useEffect(() => {
        const unsubscribe = onListingContactPanelOpen((opening) => open(opening));
        if (window.location.hash === '#consult') open({ origin: 'summary' });
        resume();
        const clearReady = markListingContactPanelReady({ panelId });
        return () => {
            unsubscribe();
            clearReady();
        };
    }, [panelId]);

    useOpeningFocus({ request, whatsappRef, formRef });

    function syncFields(nextChoice?: string) {
        const { checkIn, checkOut, guests } = controls.current;
        const next = {
            checkIn: checkIn?.value ?? '',
            checkOut: checkOut?.value ?? '',
            guests: guests?.value ?? ''
        };
        const typed = typedFields.current;
        typedFields.current = markTypedFields({ typed, values, next, nextChoice });
        applyFields({
            next,
            nextChoice,
            badCheckIn: checkIn?.validity.badInput,
            badCheckOut: checkOut?.validity.badInput,
            badGuests: guests?.validity.badInput
        });
    }

    function applyFields({
        next,
        nextChoice = choice,
        badCheckIn,
        badCheckOut,
        badGuests
    }: {
        readonly next: FieldValues;
        readonly nextChoice?: string;
        readonly badCheckIn?: boolean;
        readonly badCheckOut?: boolean;
        readonly badGuests?: boolean;
    }) {
        draftRevision.current += 1;
        const dates = {
            locale,
            checkIn: badCheckIn ? '' : next.checkIn,
            checkOut: badCheckOut ? '' : next.checkOut
        };
        const party =
            !badGuests && next.guests === ''
                ? undefined
                : badGuests
                  ? Number.NaN
                  : Number(next.guests);
        const chosen = readUnitChoice({ next, nextChoice })?.chosen;
        const input: BuildInquiryMessageInput = chosen
            ? { ...dates, guests: party, units: chosen.items.length > 0 ? chosen.label : null }
            : party === undefined
              ? { ...dates, guests: undefined }
              : { ...dates, guests: party, capacity: guestLimit ?? 0 };
        setValues(next);
        setChoice(nextChoice);
        if (badCheckIn || badCheckOut) {
            const invalidDate = t('accommodations.detail.listingContact.errors.invalidDate');
            setErrors({
                ...validateInquiryFields(input),
                ...(badCheckIn && { checkIn: invalidDate }),
                ...(badCheckOut && { checkOut: invalidDate })
            });
            return;
        }
        if (messageEdited) {
            setErrors(validateInquiryFields(input));
            return;
        }
        const result = buildInquiryMessage(input);
        setErrors(result.errors);
        if (result.message !== undefined) setDraft(result.message);
    }

    function captureDraftReset() {
        const submittedRevision = draftRevision.current;
        return () => {
            if (draftRevision.current !== submittedRevision) return false;
            setValues(emptyFields);
            setDraft(buildInquiryMessage({ locale }).message ?? '');
            setErrors(undefined);
            setContactDraft(emptyContactDraft);
            setMessageEdited(false);
            setChoice(GENERAL_INQUIRY);
            setUnitsUnavailable(false);
            typedFields.current = NOTHING_TYPED;
            pageSearch.current = {};
            for (const field of fields) {
                const control = controls.current[field];
                if (control) control.value = '';
            }
            return true;
        };
    }

    const body = (
        <DialogBody className={styles.body}>
            {display && (
                <p className={styles.price}>
                    <strong>{getListingContactAmountLabel({ price, display, locale })}</strong>{' '}
                    {display.unit}
                </p>
            )}
            <ListingInquiryLayout
                listingId={accommodation.id}
                origin="panel"
                locale={locale}
                phone={phone}
                email={email}
                whatsappRef={whatsappRef}
                whatsapp={
                    hasWhatsapp
                        ? {
                              accommodationId: accommodation.id,
                              // The WhatsApp message asks about whatever is named here.
                              accommodationName: unitsInWords
                                  ? `${accommodationName}: ${unitsInWords}`
                                  : accommodationName,
                              signInHref: whatsappSignInHref,
                              onSignIn: keepForSignIn,
                              locale,
                              origin: 'panel'
                          }
                        : undefined
                }
            >
                <section
                    ref={formRef}
                    aria-label={t('accommodations.detail.listingContact.bar.inquire')}
                    tabIndex={-1}
                    onSubmitCapture={(event) => {
                        // Native controls outside the form can hold partial entries without
                        // firing an event or exposing them through their serialized value.
                        const invalid = fields
                            .map((field) => controls.current[field])
                            .find((control) => control?.validity.badInput);
                        if (!invalid) return;
                        event.preventDefault();
                        event.stopPropagation();
                        syncFields();
                        invalid.focus();
                    }}
                >
                    {action.hasConversation && (
                        <ExistingConversationLink
                            href={action.href}
                            label={action.label}
                            locale={locale}
                        />
                    )}
                    {(!action.hasConversation || isFollowUp) && (
                        <>
                            {unitChoice && (
                                <RequestedUnitsField
                                    options={unitChoice.options}
                                    value={unitChoice.chosen.value}
                                    isUnavailable={unitsUnavailable}
                                    onChange={(value) => {
                                        setUnitsUnavailable(false);
                                        syncFields(value);
                                    }}
                                    selectRef={unitsRef}
                                    locale={locale}
                                />
                            )}
                            <ListingContactFields
                                fieldId={fieldId}
                                values={values}
                                errors={errors}
                                guestLimit={guestLimit}
                                isOptionalShown={Boolean(units)}
                                isOverMaxGuests={isOverMaxGuests}
                                controls={controls}
                                onSync={() => syncFields()}
                                locale={locale}
                            />
                            {units && (
                                <UnitInquiryNotices
                                    maxGuestsId={`${fieldId}-guests-max`}
                                    isOverMaxGuests={isOverMaxGuests}
                                    isMessageOutdated={isMessageOutdated}
                                    locale={locale}
                                />
                            )}
                            <ContactPanelDraftContext.Provider
                                value={{
                                    draft: contactDraft,
                                    setDraft: (update) => {
                                        draftRevision.current += 1;
                                        const next =
                                            typeof update === 'function'
                                                ? update(contactDraft)
                                                : update;
                                        if (next.editedMessage !== contactDraft.editedMessage) {
                                            setWrittenFor(selection);
                                        }
                                        setContactDraft(update);
                                    },
                                    submission,
                                    captureDraftReset
                                }}
                            >
                                <ContactHost
                                    accommodation={accommodation}
                                    locale={locale}
                                    initialMessage={draft}
                                    initialMessageInvalid={Boolean(errors)}
                                    inquiry={inquiry}
                                    onMessageEdited={() => setMessageEdited(true)}
                                    allowFollowUp={isFollowUp}
                                    messageAddition={messageAddition}
                                    onUnitsUnavailable={() => {
                                        setUnitsUnavailable(true);
                                        unitsRef.current?.focus();
                                    }}
                                    sourcePage="accommodation_contact_panel"
                                    origin={request?.origin}
                                />
                            </ContactPanelDraftContext.Provider>
                        </>
                    )}
                </section>
            </ListingInquiryLayout>
            <p className={styles.trust}>{t('accommodations.detail.listingContact.panel.trust')}</p>
        </DialogBody>
    );

    return (
        <Dialog
            variant="sheet"
            isOpen={request !== null}
            onClose={close}
            ariaLabelledBy={titleId}
        >
            <DialogHeader
                onClose={close}
                closeLabel={t('common.close')}
                titleId={titleId}
            >
                {units
                    ? t('accommodations.units.consult.title', undefined, {
                          name: accommodationName
                      })
                    : ownerFirstName
                      ? t('accommodations.detail.listingContact.panel.title', undefined, {
                            name: ownerFirstName
                        })
                      : t('accommodations.detail.listingContact.bar.inquire')}
            </DialogHeader>
            {body}
        </Dialog>
    );
}
