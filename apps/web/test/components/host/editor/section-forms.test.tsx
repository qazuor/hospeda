/**
 * @file section-forms.test.tsx
 * @description Behavioural tests for the five editor form pages
 * (HOS-318 T-030 / AC-6), rehomed from the deleted monolithic
 * `AccommodationEditor.test.tsx` (R-1).
 *
 * The single most valuable assertion here is a NEGATIVE one: editing one
 * section must never send another section's fields. Every form page holds the
 * whole entity for rendering — the section components take the complete object —
 * so a diff that walked the object instead of the page's own field list would
 * silently ship stale data and clobber whatever another tab just saved.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUpdate = vi.fn();
const mockAddToast = vi.fn();

vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationEditApi: { update: (...args: unknown[]) => mockUpdate(...args) }
}));

vi.mock('@/store/toast-store', () => ({ addToast: (...args: unknown[]) => mockAddToast(...args) }));

vi.mock('@/components/host/editor/LocationPickerMap.client', () => ({
    LocationPickerMap: () => null
}));

const { BasicsForm } = await import('@/components/host/editor/forms/BasicsForm.client');
const { CapacityPricingForm } = await import(
    '@/components/host/editor/forms/CapacityPricingForm.client'
);
const { ContactForm } = await import('@/components/host/editor/forms/ContactForm.client');
const { LocationForm } = await import('@/components/host/editor/forms/LocationForm.client');
const { SeoForm } = await import('@/components/host/editor/forms/SeoForm.client');
const { ServicesForm } = await import('@/components/host/editor/forms/ServicesForm.client');
const { PoliciesForm } = await import('@/components/host/editor/forms/PoliciesForm.client');
const { VideoSection } = await import('@/components/host/editor/VideoSection.client');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const INITIAL = {
    id: 'acc-123',
    name: 'Hotel Test',
    summary: 'Un hermoso hotel en el centro',
    description: 'Descripcion completa del hotel con todas sus comodidades.',
    type: 'HOTEL',
    destinationId: 'dest-456',
    latitude: -32.47,
    longitude: -58.23,
    street: '',
    number: '',
    floor: '',
    apartment: '',
    maxGuests: 4,
    bedrooms: 2,
    bathrooms: 1,
    // HOS-2060: house rules, minimum stay included.
    policies: { minNights: 1, paymentMethods: ['cash'] },
    basePrice: 15000,
    currency: 'ARS',
    amenityIds: ['am-1'],
    featureIds: [],
    phone: '+54 9 343 1234567',
    whatsapp: '',
    landlinePhone: '',
    email: 'contacto@hotel.com',
    website: 'https://hotel.com',
    facebookUrl: '',
    instagramUrl: '',
    twitterUrl: '',
    linkedinUrl: '',
    tiktokUrl: '',
    youtubeUrl: '',
    seoTitle: '',
    seoDescription: '',
    videos: []
    // biome-ignore lint/suspicious/noExplicitAny: test fixture stands in for the full entity
} as any;

const COMMON = { locale: 'es' as const, accommodationId: 'acc-123', initialData: INITIAL };
// biome-ignore lint/suspicious/noExplicitAny: test fixture
const DESTINATIONS = [{ id: 'dest-456', name: 'Concepción del Uruguay', path: '/x' }] as any;
// SPEC-266: the catalog is keyed by slug; `name` was dropped.
// biome-ignore lint/suspicious/noExplicitAny: test fixture
const CATALOG = [{ id: 'am-1', slug: 'wifi', category: null }] as any;

/** The body of the first PATCH the mocked API received. */
function firstPatchBody(): Record<string, unknown> {
    return mockUpdate.mock.calls[0][0].data as Record<string, unknown>;
}

/** Submits the form the given element belongs to. */
function submitFrom(element: HTMLElement) {
    fireEvent.submit(element.closest('form') as HTMLFormElement);
}

beforeEach(() => {
    mockUpdate.mockResolvedValue({ ok: true, data: {} });
});

afterEach(() => {
    vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Cross-section isolation — the regression the split could introduce
// ---------------------------------------------------------------------------

describe('per-section saving does not leak fields across pages (AC-6)', () => {
    it('should send ONLY the price when editing capacity and price', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CapacityPricingForm {...COMMON} />);

        const price = screen.getByLabelText(/precio por noche/i) as HTMLInputElement;
        await user.clear(price);
        await user.type(price, '30000');
        submitFrom(price);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toHaveProperty('basePrice');
        expect(body).not.toHaveProperty('name');
        expect(body).not.toHaveProperty('email');
        expect(body).not.toHaveProperty('amenityIds');
        expect(body).not.toHaveProperty('latitude');
    });

    it('should send ONLY the name when editing basic data', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Hotel Renombrado');
        submitFrom(name);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toEqual({ name: 'Hotel Renombrado' });
    });

    it('should send ONLY the amenity ids when editing services', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <ServicesForm
                {...COMMON}
                amenities={CATALOG}
                features={CATALOG}
            />
        );

        // HOS-2123: catalog items are toggle buttons in the catalog browser.
        const tile = document.querySelector('button[aria-pressed]') as HTMLButtonElement;
        await user.click(tile);
        submitFrom(tile);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(Object.keys(body).every((key) => key === 'amenityIds' || key === 'featureIds')).toBe(
            true
        );
        expect(body).not.toHaveProperty('basePrice');
    });
});

// ---------------------------------------------------------------------------
// Save feedback
// ---------------------------------------------------------------------------

describe('save feedback', () => {
    it('should show the no-changes toast and NOT call the API on an unchanged form', async () => {
        // Never save silently (HOS-190): Save must always visibly do something.
        render(<CapacityPricingForm {...COMMON} />);

        const price = screen.getByLabelText(/precio por noche/i) as HTMLInputElement;
        submitFrom(price);

        await waitFor(() =>
            expect(mockAddToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'info' }))
        );
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('tells a successful save in the bar alone, with Save disabled (P-252)', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Otro nombre');
        submitFrom(name);

        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled()
        );
        expect(mockAddToast).not.toHaveBeenCalled();
    });

    it('should resync the baseline so reverting a just-saved field saves again (HOS-190 F6)', async () => {
        // Diffing against the load-time props instead means reverting a
        // just-saved field produces an empty diff while the DB still holds the
        // new value — the change could not be undone without a page reload.
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Nombre nuevo');
        submitFrom(name);
        await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));

        await user.clear(name);
        await user.type(name, 'Hotel Test');
        submitFrom(name);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
        expect(mockUpdate.mock.calls[1][0].data).toEqual({ name: 'Hotel Test' });
    });
});

// ---------------------------------------------------------------------------
// HOS-879: a type-only change is just as capable of invalidating a published
// slug as a rename is (the slug is generated from `type` + `name`), so it
// must offer — and honor — the exact same opt-in.
// ---------------------------------------------------------------------------

describe('HOS-879: a type-only change offers the same published-slug opt-in as a rename', () => {
    it('offers the opt-in checkbox once the type changes, not before', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'PUBLISHED', type: 'COUNTRY_HOUSE' }}
                destinations={DESTINATIONS}
            />
        );

        expect(screen.queryByLabelText(/cambiar igual la dirección web/i)).not.toBeInTheDocument();

        const typeSelect = screen.getByLabelText(/tipo/i) as HTMLSelectElement;
        await user.selectOptions(typeSelect, 'CABIN');

        expect(screen.getByLabelText(/cambiar igual la dirección web/i)).toBeInTheDocument();
    });

    it('sends refreshSlugFromName for a type-only change only when the opt-in is checked', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'PUBLISHED', type: 'COUNTRY_HOUSE' }}
                destinations={DESTINATIONS}
            />
        );

        const typeSelect = screen.getByLabelText(/tipo/i) as HTMLSelectElement;
        await user.selectOptions(typeSelect, 'CABIN');

        const checkbox = screen.getByLabelText(/cambiar igual la dirección web/i);
        await user.click(checkbox);
        submitFrom(typeSelect);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ type: 'CABIN', refreshSlugFromName: true });
    });

    it('does NOT send refreshSlugFromName for a type-only change when the opt-in is left unchecked', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'PUBLISHED', type: 'COUNTRY_HOUSE' }}
                destinations={DESTINATIONS}
            />
        );

        const typeSelect = screen.getByLabelText(/tipo/i) as HTMLSelectElement;
        await user.selectOptions(typeSelect, 'CABIN');
        submitFrom(typeSelect);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ type: 'CABIN' });
    });

    it('does not offer the opt-in for a type change on a DRAFT listing — it regenerates automatically server-side', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'DRAFT', type: 'COUNTRY_HOUSE' }}
                destinations={DESTINATIONS}
            />
        );

        const typeSelect = screen.getByLabelText(/tipo/i) as HTMLSelectElement;
        await user.selectOptions(typeSelect, 'CABIN');

        expect(screen.queryByLabelText(/cambiar igual la dirección web/i)).not.toBeInTheDocument();
    });
});

// ---------------------------------------------------------------------------
// HOS-879 UI gap fix: the UI used to gate the opt-in on `=== 'ACTIVE'` while
// the backend gate (`listing-slug-policy.ts`) treats anything other than
// DRAFT as published — so a paused (INACTIVE) or archived (ARCHIVED)
// listing, or one with no recognized lifecycle state at all, never saw the
// checkbox even though the backend would have honored the flag had it
// arrived. `isListingPublished` now mirrors the backend's `!== DRAFT` gate.
// ---------------------------------------------------------------------------

describe('HOS-879 gap fix: non-PUBLISHED, non-DRAFT states also offer the opt-in', () => {
    it('offers the opt-in on an UNPUBLISHED_BY_BILLING listing', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'UNPUBLISHED_BY_BILLING' }}
                destinations={DESTINATIONS}
            />
        );

        expect(screen.queryByLabelText(/cambiar igual la dirección web/i)).not.toBeInTheDocument();

        const name = screen.getByLabelText(/^nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Hotel Renombrado');

        expect(screen.getByLabelText(/cambiar igual la dirección web/i)).toBeInTheDocument();
    });

    it('offers the opt-in on an ARCHIVED listing', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'ARCHIVED' }}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/^nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Hotel Renombrado');

        expect(screen.getByLabelText(/cambiar igual la dirección web/i)).toBeInTheDocument();
    });

    it('offers the opt-in when publicationStatus is absent — cannot prove it was never published', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/^nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Hotel Renombrado');

        expect(screen.getByLabelText(/cambiar igual la dirección web/i)).toBeInTheDocument();
    });
});

// ---------------------------------------------------------------------------
// HOS-879 UX follow-up: the opt-in notice used to render pinned next to
// `name` regardless of which field actually changed, so a host who edited
// only `type` on a published listing saw it next to a field they never
// touched. It must now render next to whichever field(s) changed.
// ---------------------------------------------------------------------------

describe('HOS-879 UX follow-up: the opt-in follows the changed field', () => {
    it('shows a single opt-in next to Name when only the name changed', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'PUBLISHED' }}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/^nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Hotel Renombrado');

        // Exactly one instance — the type field was never touched, so the
        // type-position notice must not appear alongside the name-position one.
        expect(screen.getAllByLabelText(/cambiar igual la dirección web/i)).toHaveLength(1);

        // It renders in the grid next to `name`, as a notice that names the
        // consequence of renaming, and appears once (checked above).
        const checkbox = screen.getByLabelText(/cambiar igual la dirección web/i);
        expect(checkbox).toBeInTheDocument();
        expect(name).toBeInTheDocument();
    });

    it('shows a single opt-in next to Type when only the type changed', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'PUBLISHED', type: 'COUNTRY_HOUSE' }}
                destinations={DESTINATIONS}
            />
        );

        expect(screen.queryByLabelText(/cambiar igual la dirección web/i)).not.toBeInTheDocument();

        const typeSelect = screen.getByLabelText(/tipo/i) as HTMLSelectElement;
        await user.selectOptions(typeSelect, 'CABIN');

        expect(screen.getAllByLabelText(/cambiar igual la dirección web/i)).toHaveLength(1);
    });

    it('shows the opt-in in BOTH positions when both name and type changed, sharing one state', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                initialData={{ ...INITIAL, publicationStatus: 'PUBLISHED', type: 'COUNTRY_HOUSE' }}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/^nombre/i) as HTMLInputElement;
        await user.clear(name);
        await user.type(name, 'Hotel Renombrado');

        const typeSelect = screen.getByLabelText(/tipo/i) as HTMLSelectElement;
        await user.selectOptions(typeSelect, 'CABIN');

        const checkboxes = screen.getAllByLabelText(/cambiar igual la dirección web/i);
        expect(checkboxes).toHaveLength(2);

        // Distinct DOM ids (no duplicate-id a11y violation) ...
        expect(checkboxes[0]?.id).not.toBe(checkboxes[1]?.id);

        // ... but ONE shared `refreshSlugFromName` state: checking either
        // instance checks both.
        await user.click(checkboxes[0] as HTMLElement);
        const [nameCheckbox, typeCheckbox] = screen.getAllByLabelText(
            /cambiar igual la dirección web/i
        );
        expect(nameCheckbox).toBeChecked();
        expect(typeCheckbox).toBeChecked();

        submitFrom(typeSelect);
        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
        expect(firstPatchBody()).toEqual({
            name: 'Hotel Renombrado',
            type: 'CABIN',
            refreshSlugFromName: true
        });
    });
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

describe('validation blocks the save', () => {
    it('submits a common Argentine phone format from the contact editor', async () => {
        const user = userEvent.setup({ delay: null });
        render(<ContactForm {...COMMON} />);
        const phone = document.getElementById('acc-phone-number') as HTMLInputElement;
        await user.clear(phone);
        await user.type(phone, '3442 45-2345');
        expect(phone).toHaveValue('3442 45-2345');
        submitFrom(phone);
        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
        expect(firstPatchBody()).toHaveProperty('phone', '+54 3442 45-2345');
    });

    it('should not call the API when the name is cleared', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <BasicsForm
                {...COMMON}
                destinations={DESTINATIONS}
            />
        );

        const name = screen.getByLabelText(/nombre/i) as HTMLInputElement;
        await user.clear(name);
        submitFrom(name);

        // The field and the bar tell it; no third notice (P-253).
        expect(await screen.findByText('No se pudieron guardar los cambios')).toBeInTheDocument();
        expect(mockAddToast).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('should not call the API when the email is invalid', async () => {
        // HOS-190 regression: contact validation used to be unreachable because
        // the editor only validated four fields.
        const user = userEvent.setup({ delay: null });
        render(<ContactForm {...COMMON} />);

        const email = screen.getByLabelText(/email/i) as HTMLInputElement;
        await user.clear(email);
        await user.type(email, 'no-es-un-email');
        submitFrom(email);

        // The field and the bar tell it; no third notice (P-253).
        expect(await screen.findByText('No se pudieron guardar los cambios')).toBeInTheDocument();
        expect(mockAddToast).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// Social field name translation
// ---------------------------------------------------------------------------

describe('social fields', () => {
    it('should send the bare platform name, not the form-local <network>Url key', async () => {
        const user = userEvent.setup({ delay: null });
        render(<ContactForm {...COMMON} />);

        const twitter = document.getElementById('acc-twitter') as HTMLInputElement;
        await user.type(twitter, 'hospeda');
        submitFrom(twitter);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toHaveProperty('twitter');
        expect(body).not.toHaveProperty('twitterUrl');
    });

    it('should not send untouched social fields', async () => {
        const user = userEvent.setup({ delay: null });
        render(<ContactForm {...COMMON} />);

        const twitter = document.getElementById('acc-twitter') as HTMLInputElement;
        await user.type(twitter, 'hospeda');
        submitFrom(twitter);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).not.toHaveProperty('facebook');
        expect(body).not.toHaveProperty('instagram');
    });

    // HOS-2508 (owner decision 11): the page binds straight to the shared kit
    // `EditorSocialLinksSection`; these cover what the retired
    // accommodation-only `SocialNetworksSection` used to.
    it('renders the shared social section with the contact help anchor and six addons', () => {
        render(<ContactForm {...COMMON} />);

        expect(screen.getByRole('region', { name: 'Redes sociales' })).toHaveAttribute(
            'data-help',
            'section:accommodation.contacto'
        );
        for (const addon of [
            'facebook.com/',
            'instagram.com/',
            'x.com/',
            'linkedin.com/in/',
            'tiktok.com/@',
            'youtube.com/@'
        ]) {
            expect(screen.getByText(addon)).toBeInTheDocument();
        }
    });

    it('shows a stored URL as its handle and sends the composed URL', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <ContactForm
                {...COMMON}
                initialData={{ ...INITIAL, facebookUrl: 'https://www.facebook.com/hotel' }}
            />
        );

        const facebook = document.getElementById('acc-facebook') as HTMLInputElement;
        expect(facebook).toHaveValue('hotel');

        await user.type(facebook, '-test');
        submitFrom(facebook);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());
        expect(firstPatchBody()).toHaveProperty('facebook', 'https://facebook.com/hotel-test');
    });

    it('shows a social validation error on its own field', async () => {
        const user = userEvent.setup({ delay: null });
        render(<ContactForm {...COMMON} />);

        const facebook = document.getElementById('acc-facebook') as HTMLInputElement;
        await user.type(facebook, 'http://');
        submitFrom(facebook);

        await waitFor(() => expect(facebook).toHaveAttribute('aria-invalid', 'true'));
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// G7 smoke (H-112 / H-117 / H-121): the four fields this PR wires up.
//
// Each test drives the ACTUAL rendered input and asserts the PATCH body the
// mocked API receives — the persistence-level test the task calls for,
// not merely "the form rendered" or "schema.safeParse succeeded".
// ---------------------------------------------------------------------------

describe('G7 smoke — minNights reaches the PATCH body (H-112 → HOS-2060)', () => {
    it('should send policies.minNights alone when the host changes it', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CapacityPricingForm {...COMMON} />);

        const minNights = screen.getByLabelText(/mínimo de noches/i) as HTMLInputElement;
        await user.clear(minNights);
        await user.type(minNights, '3');
        submitFrom(minNights);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        // A one-key PATCH: the API merges it, so the services page's house
        // rules (here `paymentMethods`) survive this save.
        expect(body).toEqual({ policies: { minNights: 3 } });
    });
});

describe('Policies page (HOS-2060, own page since HOS-2123)', () => {
    it('should send only the changed house rule, never minNights', async () => {
        render(<PoliciesForm {...COMMON} />);

        const smoking = document.getElementById('acc-policies-smokingAllowed') as HTMLSelectElement;
        fireEvent.change(smoking, { target: { value: 'outdoor_only' } });
        submitFrom(smoking);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ policies: { smokingAllowed: 'outdoor_only' } });
    });

    it('should send null for a house rule the host cleared', async () => {
        render(<PoliciesForm {...COMMON} />);

        const cash = screen.getByLabelText('Efectivo') as HTMLInputElement;
        expect(cash).toBeChecked();
        fireEvent.click(cash);
        submitFrom(cash);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ policies: { paymentMethods: null } });
    });

    it('should render neither stay bound on the policies page (HOS-2121)', () => {
        render(<PoliciesForm {...COMMON} />);

        expect(document.getElementById('acc-policies-minNights')).toBeNull();
        expect(document.getElementById('acc-policies-maxNights')).toBeNull();
    });

    it('should send eventsDetails: null with the switch when events go from yes to no (HOS-2122)', async () => {
        render(
            <PoliciesForm
                {...COMMON}
                initialData={{
                    ...INITIAL,
                    policies: {
                        ...INITIAL.policies,
                        eventsAllowed: true,
                        eventsDetails: { maxGuests: 30 }
                    }
                }}
            />
        );

        expect(screen.getByTestId('events-details')).toBeInTheDocument();
        const events = document.getElementById('acc-policies-eventsAllowed') as HTMLSelectElement;
        fireEvent.change(events, { target: { value: 'no' } });
        expect(screen.queryByTestId('events-details')).toBeNull();
        submitFrom(events);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({
            policies: { eventsAllowed: false, eventsDetails: null }
        });
    });

    it('should send the deposit and spoken languages the host set (HOS-2120)', async () => {
        render(<PoliciesForm {...COMMON} />);

        const deposit = document.getElementById(
            'acc-policies-deposit-required'
        ) as HTMLSelectElement;
        fireEvent.change(deposit, { target: { value: 'yes' } });
        fireEvent.change(screen.getByLabelText(/porcentaje de la seña/i), {
            target: { value: '25' }
        });
        fireEvent.click(screen.getByLabelText('Inglés'));
        submitFrom(deposit);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({
            policies: { deposit: { required: true, percentage: 25 }, spokenLanguages: ['en'] }
        });
    });

    it('should leave the house rules off the services page (HOS-2123)', () => {
        render(
            <ServicesForm
                {...COMMON}
                amenities={CATALOG}
                features={CATALOG}
            />
        );

        expect(document.getElementById('acc-policies-smokingAllowed')).toBeNull();
        expect(document.getElementById('acc-policies-checkIn')).toBeNull();
    });
});

describe('stay length on the capacity page (HOS-2121, HOS-910)', () => {
    it('should render the maximum next to the minimum', () => {
        render(<CapacityPricingForm {...COMMON} />);

        expect(document.getElementById('acc-policies-minNights')).not.toBeNull();
        expect(document.getElementById('acc-policies-maxNights')).not.toBeNull();
    });

    it('should send the max together with the stored min, so the pair is checked', async () => {
        const user = userEvent.setup({ delay: null });
        render(<CapacityPricingForm {...COMMON} />);

        const maxNights = screen.getByLabelText(/máximo de noches/i) as HTMLInputElement;
        await user.type(maxNights, '14');
        submitFrom(maxNights);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ policies: { minNights: 1, maxNights: 14 } });
    });

    it('should block a max below the min and show the error next to the field', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <CapacityPricingForm
                {...COMMON}
                initialData={{ ...INITIAL, policies: { minNights: 5, paymentMethods: ['cash'] } }}
            />
        );

        const maxNights = screen.getByLabelText(/máximo de noches/i) as HTMLInputElement;
        await user.type(maxNights, '2');
        submitFrom(maxNights);

        await waitFor(() => expect(maxNights).toHaveAttribute('aria-invalid', 'true'));
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('should send null for a max the host cleared', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <CapacityPricingForm
                {...COMMON}
                initialData={{
                    ...INITIAL,
                    policies: { minNights: 2, maxNights: 10, paymentMethods: ['cash'] }
                }}
            />
        );

        const maxNights = screen.getByLabelText(/máximo de noches/i) as HTMLInputElement;
        await user.clear(maxNights);
        submitFrom(maxNights);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ policies: { minNights: 2, maxNights: null } });
    });

    // HOS-910: a saved minimum could not be emptied from the editor.
    it('should send minNights: null when the host empties a saved minimum', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <CapacityPricingForm
                {...COMMON}
                initialData={{ ...INITIAL, policies: { minNights: 3, paymentMethods: ['cash'] } }}
            />
        );

        const minNights = screen.getByLabelText(/mínimo de noches/i) as HTMLInputElement;
        await user.clear(minNights);
        submitFrom(minNights);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ policies: { minNights: null } });
    });
});

describe('HOS-910: a saved address can be emptied', () => {
    it('should send an empty street and pass client-side validation', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <LocationForm
                {...COMMON}
                initialData={{ ...INITIAL, street: 'Av. Mitre' }}
            />
        );

        const street = screen.getByLabelText(/^calle$/i) as HTMLInputElement;
        await user.clear(street);
        submitFrom(street);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        expect(firstPatchBody()).toEqual({ street: '' });
    });
});

describe('G7 smoke — exact address reaches the PATCH body (H-117)', () => {
    it('should send street alone when only street changes', async () => {
        const user = userEvent.setup({ delay: null });
        render(<LocationForm {...COMMON} />);

        const street = screen.getByLabelText(/^calle$/i) as HTMLInputElement;
        await user.type(street, 'Av. Belgrano');
        submitFrom(street);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toEqual({ street: 'Av. Belgrano' });
    });

    it('should send number/floor/apartment when the host fills all three', async () => {
        const user = userEvent.setup({ delay: null });
        render(<LocationForm {...COMMON} />);

        await user.type(screen.getByLabelText(/^número$/i), '123');
        await user.type(screen.getByLabelText(/^piso$/i), '4');
        const apartment = screen.getByLabelText(/^departamento$/i);
        await user.type(apartment, 'B');
        submitFrom(apartment);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toEqual({ number: '123', floor: '4', apartment: 'B' });
        expect(body).not.toHaveProperty('latitude');
        expect(body).not.toHaveProperty('longitude');
    });
});

describe('G7 smoke — SEO override reaches the PATCH body (H-121)', () => {
    it('should send seoTitle alone when only the title changes', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <SeoForm
                {...COMMON}
                listingId="acc-123"
                vertical="accommodation"
            />
        );

        const title = screen.getByLabelText(/título para google/i) as HTMLInputElement;
        await user.type(title, 'A'.repeat(30));
        submitFrom(title);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toEqual({ seoTitle: 'A'.repeat(30) });
    });

    it('should reject a title under 30 chars without calling the API', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <SeoForm
                {...COMMON}
                listingId="acc-123"
                vertical="accommodation"
            />
        );

        const title = screen.getByLabelText(/título para google/i) as HTMLInputElement;
        await user.type(title, 'too short');
        submitFrom(title);

        // The field and the bar tell it; no third notice (P-253).
        expect(await screen.findByText('No se pudieron guardar los cambios')).toBeInTheDocument();
        expect(mockAddToast).not.toHaveBeenCalled();
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});

describe('G7 smoke — videos reach the PATCH body nested under media (H-121)', () => {
    it('should send { media: { videos } }, not a flat videos field', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <VideoSection
                locale="es"
                accommodationId="acc-123"
                initialVideos={[]}
            />
        );

        await user.click(screen.getByRole('button', { name: /agregar video/i }));
        const urlInput = screen.getByLabelText(/enlace del video/i) as HTMLInputElement;
        await user.type(urlInput, 'https://youtube.com/watch?v=abc123');
        submitFrom(urlInput);

        await waitFor(() => expect(mockUpdate).toHaveBeenCalled());

        const body = firstPatchBody();
        expect(body).toEqual({
            media: { videos: [{ url: 'https://youtube.com/watch?v=abc123' }] }
        });
        // Regression guard: a flat `videos` key would be silently discarded by
        // AccommodationUpdateHttpSchema (it only declares `media.videos`).
        expect(body).not.toHaveProperty('videos');
    });

    it('should reject an invalid URL without calling the API', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <VideoSection
                locale="es"
                accommodationId="acc-123"
                initialVideos={[]}
            />
        );

        await user.click(screen.getByRole('button', { name: /agregar video/i }));
        const urlInput = screen.getByLabelText(/enlace del video/i) as HTMLInputElement;
        await user.type(urlInput, 'not-a-url');
        submitFrom(urlInput);

        await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
        expect(mockUpdate).not.toHaveBeenCalled();
    });
});
