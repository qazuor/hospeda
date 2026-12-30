/**
 * Component tests for ListingGalleryManager (HOS-382).
 *
 * Mirrors the accommodation GalleryManager component tests. Tests:
 *  1. Splits list into featured (portada) slot and gallery grid
 *  2. Shows empty portada state when no featured row
 *  3. Shows portada image when a featured row exists
 *  4. Adding a gallery photo: upload → addMedia
 *  5. Removing a gallery photo calls removeMedia
 *  6. Removing portada calls removeMedia with the featured row's id
 *  7. Setting portada: upload → addMedia → setFeatured sequence
 *  8. Load error displays inline error alert
 *  9. entityType passed to uploadEntityImage matches the `vertical` prop
 *     (HOS-382-specific: this is the vertical-agnostic wiring the
 *     accommodation precedent doesn't need to cover)
 *
 * Mocking strategy: the four useListingMedia* hooks and useMediaUpload are
 * mocked at the module level so we can control their return values
 * (mutations and query state) without any network calls.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mocks (declared before any import of the component under test)
// ---------------------------------------------------------------------------

const mockListData: {
    data: Array<Record<string, unknown>>;
    isLoading: boolean;
    isError: boolean;
} = {
    data: [],
    isLoading: false,
    isError: false
};

const mockAddMutateAsync = vi.fn();
const mockRemoveMutateAsync = vi.fn();
const mockSetFeaturedMutateAsync = vi.fn();
const mockAddFeaturedMutateAsync = vi.fn();
const mockUploadEntityImageMutateAsync = vi.fn();
const mockDeleteImageMutateAsync = vi.fn();
const mockAuthUser: { current: { id: string } | null } = { current: null };

/**
 * Exhaustive by design — NOT `importOriginal` with a spread. These tests render
 * without a `QueryClientProvider`, so a real export would throw a react-query
 * error naming neither the hook nor this file; the explicit form fails with
 * vitest's own "No <name> export is defined on the mock" instead.
 */
vi.mock('@/features/listing/hooks/useListingMedia', () => ({
    useListingMediaList: () => mockListData,
    useListingMediaAdd: () => ({
        mutateAsync: mockAddMutateAsync,
        isPending: false,
        isError: false
    }),
    useListingMediaRemove: () => ({
        mutateAsync: mockRemoveMutateAsync,
        isPending: false,
        isError: false,
        variables: undefined
    }),
    useListingMediaSetFeatured: () => ({
        mutateAsync: mockSetFeaturedMutateAsync,
        isPending: false,
        isError: false
    }),
    // HOS-803: the portada uploader now registers the cover in ONE request
    // instead of add + setFeatured, so the tree reaches this hook too.
    useListingMediaAddFeatured: () => ({
        mutateAsync: mockAddFeaturedMutateAsync,
        isPending: false,
        isError: false
    })
}));

vi.mock('@/hooks/use-media-upload', () => ({
    useMediaUpload: () => ({
        uploadEntityImage: {
            mutateAsync: mockUploadEntityImageMutateAsync,
            isPending: false,
            isError: false
        },
        // HOS-2785: best-effort cleanup of the Cloudinary asset when the add is refused.
        deleteImage: {
            mutateAsync: mockDeleteImageMutateAsync,
            isPending: false,
            isError: false
        }
    })
}));

// HOS-2785: the manager reads the signed-in user to tell an own listing from a foreign one.
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: mockAuthUser.current })
}));

// @repo/schemas mock — provide ModerationStatusEnum (HOS-2495: no listing cap)
// Spread the real module so exports reached through shared code (e.g. the
// error parsers in `@/lib/errors`) stay defined; only the values below are pinned.
vi.mock('@repo/schemas', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/schemas')>()),
    ModerationStatusEnum: { APPROVED: 'APPROVED', PENDING: 'PENDING', REJECTED: 'REJECTED' }
}));

// ---------------------------------------------------------------------------
// Import component AFTER mocks
// ---------------------------------------------------------------------------

import { ApiError } from '@/lib/errors';
import { ListingGalleryManager } from '../ListingGalleryManager';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeFeaturedRow(id = 'featured-1') {
    return {
        id,
        venueId: 'ent-1',
        url: `https://example.com/${id}.jpg`,
        isFeatured: true,
        state: 'visible',
        sortOrder: 0,
        moderationState: 'APPROVED',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
}

function makeGalleryRow(id: string, sortOrder = 1) {
    return {
        id,
        venueId: 'ent-1',
        url: `https://example.com/${id}.jpg`,
        isFeatured: false,
        state: 'visible',
        sortOrder,
        moderationState: 'APPROVED',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function renderGalleryManager() {
    return render(
        <ListingGalleryManager
            vertical="venue"
            entityId="ent-1"
        />
    );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
    mockListData.data = [];
    mockListData.isLoading = false;
    mockListData.isError = false;
    mockAddMutateAsync.mockReset();
    mockRemoveMutateAsync.mockReset();
    mockSetFeaturedMutateAsync.mockReset();
    mockUploadEntityImageMutateAsync.mockReset();
    mockAddFeaturedMutateAsync.mockReset();
    mockDeleteImageMutateAsync.mockReset();
    mockAuthUser.current = null;
});

it.each([
    'venue',
    'experience'
] as const)('shows the published and rejected covers for %s', (vertical) => {
    mockListData.data = [
        makeFeaturedRow(),
        {
            ...makeGalleryRow('proposal'),
            isCoverProposal: true,
            moderationState: 'REJECTED',
            rejectionReason: 'La foto está borrosa'
        }
    ];
    render(
        <ListingGalleryManager
            vertical={vertical}
            entityId="ent-1"
        />
    );
    expect(screen.getByText('admin-pages.gallery.portada.published')).toBeDefined();
    expect(
        screen
            .getByRole('img', { name: 'admin-pages.gallery.portada.rejectedProposal' })
            .getAttribute('src')
    ).toBe('https://example.com/proposal.jpg');
    expect(screen.getByTestId('gallery-photo-count').textContent).toBe('(0)');
    expect(screen.getByText('La foto está borrosa')).toBeDefined();
    fireEvent.click(
        screen.getByRole('button', { name: 'admin-pages.gallery.portada.removeProposal' })
    );
    expect(mockRemoveMutateAsync).toHaveBeenCalledWith({ mediaId: 'proposal' });
});

afterEach(() => {
    vi.clearAllMocks();
});

describe('ListingGalleryManager — split: featured vs gallery', () => {
    it('renders the portada empty state when no featured row', () => {
        mockListData.data = [makeGalleryRow('g1'), makeGalleryRow('g2', 2)];

        renderGalleryManager();

        expect(screen.getByText('admin-pages.gallery.portada.empty')).toBeDefined();
        const imgs = document.querySelectorAll('img');
        expect(imgs).toHaveLength(2);
    });

    it('shows the portada image when a featured row exists', () => {
        const featured = makeFeaturedRow('feat-1');
        const gallery = makeGalleryRow('g1');
        mockListData.data = [featured, gallery];

        renderGalleryManager();

        const portadaSection = screen.getByRole('region', {
            name: 'admin-pages.gallery.portada.title'
        });
        const portadaImg = portadaSection.querySelector('img');
        expect(portadaImg).not.toBeNull();
        expect((portadaImg as HTMLImageElement).src).toContain('feat-1');

        expect(screen.queryByText('admin-pages.gallery.portada.empty')).toBeNull();

        const allImgs = document.querySelectorAll('img');
        expect(allImgs).toHaveLength(2);
    });
});

describe('ListingGalleryManager — add gallery photo', () => {
    it('TEST:1819:6 AC:1:3 sends the venue media entity type on gallery upload', async () => {
        const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
        mockAddMutateAsync.mockResolvedValue({
            id: 'new-row',
            url: 'https://cdn.example.com/new.jpg',
            isFeatured: false
        });

        mockListData.data = [];
        renderGalleryManager();

        const inputs = document.querySelectorAll('input[type="file"]');
        const galleryInput = inputs[1] as HTMLInputElement;

        fireEvent.change(galleryInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockUploadEntityImageMutateAsync.mock.calls[0]?.[0]).toEqual({
                file,
                entityType: 'venue',
                entityId: 'ent-1',
                role: 'gallery'
            });
            expect(mockAddMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://cdn.example.com/new.jpg',
                    publicId: 'hospeda/dev/new',
                    moderationState: 'APPROVED'
                })
            );
        });
        expect(mockSetFeaturedMutateAsync).not.toHaveBeenCalled();
    });
});

describe('ListingGalleryManager — remove gallery photo', () => {
    it('calls removeMedia with the correct mediaId', async () => {
        const row = makeGalleryRow('g-del');
        mockListData.data = [row];
        mockRemoveMutateAsync.mockResolvedValue('g-del');

        renderGalleryManager();

        const gallerySection = screen.getByRole('region', {
            name: 'admin-pages.gallery.grid.title'
        });
        const removeBtn = gallerySection.querySelector(
            'button[aria-label="admin-pages.gallery.grid.actions.remove"]'
        );
        expect(removeBtn).not.toBeNull();

        fireEvent.click(removeBtn as Element);

        await waitFor(() => {
            expect(mockRemoveMutateAsync).toHaveBeenCalledWith({ mediaId: 'g-del' });
        });
    });
});

describe('ListingGalleryManager — remove portada', () => {
    it('calls removeMedia with the featured row id', async () => {
        const featured = makeFeaturedRow('feat-del');
        mockListData.data = [featured];
        mockRemoveMutateAsync.mockResolvedValue('feat-del');

        renderGalleryManager();

        const portadaSection = screen.getByRole('region', {
            name: 'admin-pages.gallery.portada.title'
        });
        const removeBtn = portadaSection.querySelector(
            'button[aria-label="admin-pages.gallery.portada.actions.remove"]'
        );
        expect(removeBtn).not.toBeNull();

        fireEvent.click(removeBtn as Element);

        await waitFor(() => {
            expect(mockRemoveMutateAsync).toHaveBeenCalledWith({ mediaId: 'feat-del' });
        });
        expect(mockSetFeaturedMutateAsync).not.toHaveBeenCalled();
    });
});

describe('ListingGalleryManager — grid remove button uses its own accessible name', () => {
    it('gives the grid remove button a DIFFERENT accessible name than the portada remove button', () => {
        const featured = makeFeaturedRow('feat-1');
        const gallery = makeGalleryRow('g1');
        mockListData.data = [featured, gallery];

        renderGalleryManager();

        // Regression guard: both buttons used to share the same i18n key,
        // so a screen reader announced "Quitar portada" on every gallery
        // photo — not just the actual cover. They must now resolve to
        // distinct, non-empty accessible names.
        const portadaRemoveBtn = screen.getByRole('button', {
            name: 'admin-pages.gallery.portada.actions.remove'
        });
        const gridRemoveBtn = screen.getByRole('button', {
            name: 'admin-pages.gallery.grid.actions.remove'
        });

        expect(portadaRemoveBtn.getAttribute('aria-label')).toBe(
            'admin-pages.gallery.portada.actions.remove'
        );
        expect(gridRemoveBtn.getAttribute('aria-label')).toBe(
            'admin-pages.gallery.grid.actions.remove'
        );
        expect(gridRemoveBtn.getAttribute('aria-label')).not.toBe(
            portadaRemoveBtn.getAttribute('aria-label')
        );
    });
});

describe('ListingGalleryManager — alt derived from entity name', () => {
    it('sends a non-empty alt on addMedia when entityName is provided', async () => {
        const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
        mockAddMutateAsync.mockResolvedValue({
            id: 'new-row',
            url: 'https://cdn.example.com/new.jpg',
            isFeatured: false
        });

        mockListData.data = [];
        render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                entityName="Parrilla El Fogón"
            />
        );

        const inputs = document.querySelectorAll('input[type="file"]');
        const galleryInput = inputs[1] as HTMLInputElement;

        fireEvent.change(galleryInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockAddMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({ alt: 'Parrilla El Fogón' })
            );
        });
    });

    it('does NOT send an alt key on addMedia when entityName is absent', async () => {
        const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
        mockAddMutateAsync.mockResolvedValue({
            id: 'new-row',
            url: 'https://cdn.example.com/new.jpg',
            isFeatured: false
        });

        mockListData.data = [];
        renderGalleryManager();

        const inputs = document.querySelectorAll('input[type="file"]');
        const galleryInput = inputs[1] as HTMLInputElement;

        fireEvent.change(galleryInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockAddMutateAsync).toHaveBeenCalled();
        });
        const call = mockAddMutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(Object.hasOwn(call, 'alt')).toBe(false);
    });
});

it.each([
    'venue',
    'experience'
] as const)('disables stars for unapproved %s gallery photos and shows why', (vertical) => {
    mockListData.data = [
        { ...makeGalleryRow('pending'), moderationState: 'PENDING' },
        { ...makeGalleryRow('rejected', 2), moderationState: 'REJECTED' }
    ];
    render(
        <ListingGalleryManager
            vertical={vertical}
            entityId="listing-1"
        />
    );
    const stars = screen.getAllByRole('button', {
        name: 'admin-pages.gallery.grid.actions.makeCover'
    });
    expect(stars).toHaveLength(2);
    for (const star of stars) {
        expect(star).toHaveProperty('disabled', true);
        fireEvent.click(star);
    }
    expect(screen.getAllByText('admin-pages.gallery.grid.coverRequiresApproval')).toHaveLength(2);
    expect(mockSetFeaturedMutateAsync).not.toHaveBeenCalled();
});

describe('ListingGalleryManager — set portada (upload → add → setFeatured)', () => {
    it('calls upload → addFeaturedMedia in ONE request for portada upload', async () => {
        const file = new File(['data'], 'portada.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/portada.jpg',
            publicId: 'hospeda/dev/portada'
        });
        mockAddFeaturedMutateAsync.mockResolvedValue({
            media: {
                id: 'portada-row',
                url: 'https://cdn.example.com/portada.jpg',
                isFeatured: true
            },
            previousFeatured: null
        });

        mockListData.data = [];
        renderGalleryManager();

        const inputs = document.querySelectorAll('input[type="file"]');
        const portadaInput = inputs[0] as HTMLInputElement;

        fireEvent.change(portadaInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockUploadEntityImageMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({ role: 'gallery' })
            );
            expect(mockAddFeaturedMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({ url: 'https://cdn.example.com/portada.jpg' })
            );
        });

        // HOS-803: the cover used to be registered as an ordinary gallery row
        // and promoted afterwards. That first call ran the gallery cap, which
        // counts the gallery alone, so an owner at the cap was refused at step
        // one and never reached step two. Asserting the two old calls are ABSENT
        // is the point: a regression would re-introduce them and pass the
        // positive assertion above unchanged.
        expect(mockAddMutateAsync).not.toHaveBeenCalled();
        expect(mockSetFeaturedMutateAsync).not.toHaveBeenCalled();
        await waitFor(() => {
            expect(mockAddFeaturedMutateAsync).toHaveBeenCalledTimes(1);
        });
    });

    // Regression guard: `handlePortadaFile` has its OWN `...(derivedAlt ? {
    // alt: derivedAlt } : {})` spread, separate from the gallery-grid
    // handler's. The grid-path tests above ("alt derived from entity name")
    // exercise a completely different code path and would stay green even
    // if this spread were removed from the portada handler alone.
    it('sends a non-empty alt on the portada cover call when entityName is provided', async () => {
        const file = new File(['data'], 'portada.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/portada.jpg',
            publicId: 'hospeda/dev/portada'
        });
        mockAddFeaturedMutateAsync.mockResolvedValue({
            media: {
                id: 'portada-row',
                url: 'https://cdn.example.com/portada.jpg',
                isFeatured: true
            },
            previousFeatured: null
        });

        mockListData.data = [];
        render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                entityName="Parrilla El Fogón"
            />
        );

        const inputs = document.querySelectorAll('input[type="file"]');
        const portadaInput = inputs[0] as HTMLInputElement;

        fireEvent.change(portadaInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockAddFeaturedMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({ alt: 'Parrilla El Fogón' })
            );
        });
    });

    it('does NOT send an alt key on the portada cover call when entityName is absent', async () => {
        const file = new File(['data'], 'portada.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/portada.jpg',
            publicId: 'hospeda/dev/portada'
        });
        mockAddFeaturedMutateAsync.mockResolvedValue({
            media: {
                id: 'portada-row',
                url: 'https://cdn.example.com/portada.jpg',
                isFeatured: true
            },
            previousFeatured: null
        });

        mockListData.data = [];
        renderGalleryManager();

        const inputs = document.querySelectorAll('input[type="file"]');
        const portadaInput = inputs[0] as HTMLInputElement;

        fireEvent.change(portadaInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockAddFeaturedMutateAsync).toHaveBeenCalled();
        });
        const call = mockAddFeaturedMutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(Object.hasOwn(call, 'alt')).toBe(false);
    });
});

describe('ListingGalleryManager — gated on entity-detail loading too (race regression guard)', () => {
    it('keeps the loading skeleton (no upload controls) while isEntityLoading is true, even though the media query already settled', () => {
        // Reproduces the race: the media list resolves fast (few rows), while
        // the parallel entity-detail query (source of `entityName`, e.g.
        // useVenueQuery/useExperienceQuery) is still in flight. If the
        // gallery UI gated on the media query alone, the upload controls
        // would render here with `entityName` undefined — and since there is
        // no update-media endpoint, an upload started in this window would
        // be stuck with `alt=null` forever.
        mockListData.isLoading = false;
        mockListData.data = [];

        render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                isEntityLoading={true}
            />
        );

        expect(document.querySelectorAll('input[type="file"]')).toHaveLength(0);
        expect(
            screen.queryByRole('button', { name: 'admin-pages.gallery.grid.actions.add' })
        ).toBeNull();
        expect(
            screen.queryByRole('region', { name: 'admin-pages.gallery.portada.title' })
        ).toBeNull();
    });

    it('renders the upload controls once BOTH the media query and isEntityLoading have settled', () => {
        mockListData.isLoading = false;
        mockListData.data = [];

        render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                entityName="Parrilla El Fogón"
                isEntityLoading={false}
            />
        );

        expect(document.querySelectorAll('input[type="file"]').length).toBeGreaterThan(0);
        expect(
            screen.getByRole('region', { name: 'admin-pages.gallery.portada.title' })
        ).toBeDefined();
    });
});

describe('ListingGalleryManager — load error', () => {
    it('shows a load error alert when isError is true', () => {
        mockListData.isError = true;
        mockListData.data = [];

        renderGalleryManager();

        const alert = screen.getByRole('alert');
        expect(alert).toBeDefined();
        expect(alert.textContent).toContain('admin-pages.gallery.errors.loadFailed');
    });
});

describe('ListingGalleryManager — vertical prop wiring', () => {
    it('passes entityType="experience" to the upload mutation when vertical="experience"', async () => {
        const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
        mockAddMutateAsync.mockResolvedValue({
            id: 'new-row',
            url: 'https://cdn.example.com/new.jpg',
            isFeatured: false
        });

        mockListData.data = [];
        render(
            <ListingGalleryManager
                vertical="experience"
                entityId="ent-2"
            />
        );

        const inputs = document.querySelectorAll('input[type="file"]');
        const galleryInput = inputs[1] as HTMLInputElement;

        fireEvent.change(galleryInput, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockUploadEntityImageMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({
                    entityType: 'experience',
                    entityId: 'ent-2',
                    role: 'gallery'
                })
            );
        });
    });
});

// ---------------------------------------------------------------------------
// HOS-389 §1 — promote an existing gallery photo to portada
// ---------------------------------------------------------------------------

describe('ListingGalleryManager — make cover', () => {
    /**
     * Scoped to the grid region so the portada slot's own controls can never
     * be mistaken for a tile action.
     */
    function findMakeCoverButtons() {
        const gallerySection = screen.getByRole('region', {
            name: 'admin-pages.gallery.grid.title'
        });
        return Array.from(
            gallerySection.querySelectorAll(
                'button[aria-label="admin-pages.gallery.grid.actions.makeCover"]'
            )
        );
    }

    it('exposes a make-cover action on every gallery tile', () => {
        // The harness renders an EMPTY gallery by default, so the rows have to
        // be seeded or this passes by rendering nothing at all.
        mockListData.data = [makeGalleryRow('g-1'), makeGalleryRow('g-2', 2)];

        renderGalleryManager();

        expect(findMakeCoverButtons()).toHaveLength(2);
    });

    it('promotes the clicked photo, by id', () => {
        mockListData.data = [makeGalleryRow('g-1'), makeGalleryRow('g-2', 2)];
        mockSetFeaturedMutateAsync.mockResolvedValue({ id: 'g-2' });

        renderGalleryManager();

        const buttons = findMakeCoverButtons();
        fireEvent.click(buttons[1] as Element);

        expect(mockSetFeaturedMutateAsync).toHaveBeenCalledTimes(1);
        // Asserts the id, not merely that something was called: a handler
        // closing over the wrong variable still satisfies a call-count check.
        expect(mockSetFeaturedMutateAsync).toHaveBeenCalledWith({ mediaId: 'g-2' });
    });
});

// ---------------------------------------------------------------------------
// HOS-2495 AC-23 — no literal cap for a listing vertical
// ---------------------------------------------------------------------------

describe('ListingGalleryManager — no client-side cap (HOS-2495)', () => {
    it.each([
        ['venue', 31],
        ['experience', 31]
    ] as const)('shows the bare count, keeps the add button usable and no cap alert with %s at %i photos', async (vertical, count) => {
        // Arrange: one past the old literal cap of 30.
        mockListData.data = Array.from({ length: count }, (_, index) =>
            makeGalleryRow(`g${index}`, index + 1)
        );
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
        mockAddMutateAsync.mockResolvedValue({
            id: 'new-row',
            url: 'https://cdn.example.com/new.jpg',
            isFeatured: false
        });

        // Act
        render(
            <ListingGalleryManager
                vertical={vertical}
                entityId="ent-1"
            />
        );
        const addButton = screen.getByRole('button', {
            name: 'admin-pages.gallery.grid.actions.add'
        });
        const galleryInput = document.querySelectorAll('input[type="file"]')[1] as HTMLInputElement;
        const openPicker = vi.spyOn(galleryInput, 'click');
        fireEvent.click(addButton);
        fireEvent.change(galleryInput, {
            target: { files: [new File(['data'], 'photo.jpg', { type: 'image/jpeg' })] }
        });

        // Assert
        expect(screen.getByTestId('gallery-photo-count').textContent).toBe(`(${count})`);
        expect(screen.queryByText(/\/\s*\d+/)).toBeNull();
        expect(addButton).toBeEnabled();
        expect(openPicker).toHaveBeenCalledTimes(1);
        await waitFor(() => {
            expect(mockUploadEntityImageMutateAsync).toHaveBeenCalledTimes(1);
        });
        expect(screen.queryByText(/admin-pages\.gallery\.grid\.cap/)).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

// ---------------------------------------------------------------------------
// HOS-2785: adding a photo to a listing the admin does not own
// ---------------------------------------------------------------------------

describe('ListingGalleryManager — foreign listing (HOS-2785)', () => {
    const OWNER_ID = 'owner-1';
    const ADMIN_ID = 'admin-1';
    const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });

    function renderWithOwner(entityOwnerId: string | null) {
        return render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                entityOwnerId={entityOwnerId}
            />
        );
    }

    function uploadGalleryFile() {
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [file] } });
    }

    beforeEach(() => {
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
    });

    it('does not send a moderation verdict when the signed-in user is not the owner', async () => {
        mockAuthUser.current = { id: ADMIN_ID };
        mockAddMutateAsync.mockResolvedValue({ id: 'new-row' });

        renderWithOwner(OWNER_ID);
        uploadGalleryFile();

        await waitFor(() => {
            expect(mockAddMutateAsync).toHaveBeenCalledTimes(1);
        });
        const payload = mockAddMutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(payload.url).toBe('https://cdn.example.com/new.jpg');
        expect(payload).not.toHaveProperty('moderationState');
    });

    it('does not send a moderation verdict on the portada upload either', async () => {
        mockAuthUser.current = { id: ADMIN_ID };
        mockAddFeaturedMutateAsync.mockResolvedValue({ id: 'new-row' });

        renderWithOwner(OWNER_ID);
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[0] as HTMLInputElement, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockAddFeaturedMutateAsync).toHaveBeenCalledTimes(1);
        });
        const payload = mockAddFeaturedMutateAsync.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(payload).not.toHaveProperty('moderationState');
    });

    it('keeps sending APPROVED when the signed-in user owns the listing', async () => {
        mockAuthUser.current = { id: OWNER_ID };
        mockAddMutateAsync.mockResolvedValue({ id: 'new-row' });

        renderWithOwner(OWNER_ID);
        uploadGalleryFile();

        await waitFor(() => {
            expect(mockAddMutateAsync).toHaveBeenCalledWith(
                expect.objectContaining({ moderationState: 'APPROVED' })
            );
        });
    });

    it('shows a message for the refusal reason instead of the generic one', async () => {
        mockAuthUser.current = { id: ADMIN_ID };
        mockAddMutateAsync.mockRejectedValue(
            new ApiError('Forbidden', { status: 403, code: 'FORBIDDEN' })
        );

        renderWithOwner(OWNER_ID);
        uploadGalleryFile();

        expect(await screen.findByText('common.apiError.FORBIDDEN')).toBeDefined();
        expect(screen.queryByText('admin-pages.gallery.errors.addFailed')).toBeNull();
    });

    it('falls back to the generic add message when the refusal carries no known code', async () => {
        mockAuthUser.current = { id: ADMIN_ID };
        mockAddMutateAsync.mockRejectedValue(new Error('boom'));

        renderWithOwner(OWNER_ID);
        uploadGalleryFile();

        expect(await screen.findByText('admin-pages.gallery.errors.addFailed')).toBeDefined();
    });

    it('deletes the uploaded Cloudinary asset when the add is refused', async () => {
        mockAuthUser.current = { id: ADMIN_ID };
        mockAddMutateAsync.mockRejectedValue(
            new ApiError('Forbidden', { status: 403, code: 'FORBIDDEN' })
        );
        mockDeleteImageMutateAsync.mockResolvedValue({});

        renderWithOwner(OWNER_ID);
        uploadGalleryFile();

        await waitFor(() => {
            expect(mockDeleteImageMutateAsync).toHaveBeenCalledWith({
                publicId: 'hospeda/dev/new'
            });
        });
    });

    it('still reports the refusal when the cleanup itself fails', async () => {
        mockAuthUser.current = { id: ADMIN_ID };
        mockAddMutateAsync.mockRejectedValue(
            new ApiError('Forbidden', { status: 403, code: 'FORBIDDEN' })
        );
        mockDeleteImageMutateAsync.mockRejectedValue(new Error('cleanup failed'));

        renderWithOwner(OWNER_ID);
        uploadGalleryFile();

        expect(await screen.findByText('common.apiError.FORBIDDEN')).toBeDefined();
    });
});

describe('ListingGalleryManager — pending approval notice and cleanup scope (HOS-2785)', () => {
    const NOTICE = 'admin-pages.gallery.notices.pendingApproval';
    const file = new File(['data'], 'photo.jpg', { type: 'image/jpeg' });

    function renderForeign() {
        mockAuthUser.current = { id: 'admin-1' };
        return render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                entityOwnerId="owner-1"
            />
        );
    }

    beforeEach(() => {
        mockUploadEntityImageMutateAsync.mockResolvedValue({
            url: 'https://cdn.example.com/new.jpg',
            publicId: 'hospeda/dev/new'
        });
        mockAddMutateAsync.mockResolvedValue({ id: 'new-row' });
        mockAddFeaturedMutateAsync.mockResolvedValue({ id: 'new-row' });
        mockDeleteImageMutateAsync.mockResolvedValue({});
    });

    it('says the gallery photo is pending approval on a foreign listing', async () => {
        renderForeign();
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [file] } });

        expect(await screen.findByText(NOTICE)).toBeDefined();
    });

    it('says the portada photo is pending approval on a foreign listing', async () => {
        renderForeign();
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[0] as HTMLInputElement, { target: { files: [file] } });

        expect(await screen.findByText(NOTICE)).toBeDefined();
    });

    it('does not show the notice on an own listing', async () => {
        mockAuthUser.current = { id: 'owner-1' };
        render(
            <ListingGalleryManager
                vertical="venue"
                entityId="ent-1"
                entityOwnerId="owner-1"
            />
        );
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [file] } });

        await waitFor(() => expect(mockAddMutateAsync).toHaveBeenCalledTimes(1));
        expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it('does not show the notice when the add is refused', async () => {
        mockAddMutateAsync.mockRejectedValue(
            new ApiError('Forbidden', { status: 403, code: 'FORBIDDEN' })
        );
        renderForeign();
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [file] } });

        expect(await screen.findByText('common.apiError.FORBIDDEN')).toBeDefined();
        expect(screen.queryByText(NOTICE)).toBeNull();
    });

    it.each([
        ['a network error', new Error('Failed to fetch')],
        ['a 504 timeout', new ApiError('Gateway Timeout', { status: 504 })],
        ['a 500', new ApiError('boom', { status: 500 })]
    ])('keeps the Cloudinary asset on %s, because the row may exist', async (_name, failure) => {
        mockAddMutateAsync.mockRejectedValue(failure);
        renderForeign();
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [file] } });

        await waitFor(() => expect(mockAddMutateAsync).toHaveBeenCalledTimes(1));
        await screen.findByRole('alert');
        expect(mockDeleteImageMutateAsync).not.toHaveBeenCalled();
    });

    it.each([400, 404, 409])('deletes the Cloudinary asset on a %i refusal', async (status) => {
        mockAddMutateAsync.mockRejectedValue(new ApiError('refused', { status }));
        renderForeign();
        const inputs = document.querySelectorAll('input[type="file"]');
        fireEvent.change(inputs[1] as HTMLInputElement, { target: { files: [file] } });

        await waitFor(() => {
            expect(mockDeleteImageMutateAsync).toHaveBeenCalledWith({
                publicId: 'hospeda/dev/new'
            });
        });
    });
});
