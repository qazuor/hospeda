/**
 * @file PhotoSection.test.tsx
 * @description Tests for the self-contained PhotoSection component (SPEC-204).
 *
 * Covers:
 * - On mount: hydrates from listMedia and splits featured vs gallery
 * - SSR initial* props shown as first-paint until listMedia resolves
 * - Adding a gallery photo calls addMedia and shows it in the grid
 * - Removing a gallery photo calls removeMedia and removes it from state
 * - Setting a new featured calls upload → addFeaturedMedia (ONE request,
 *   HOS-803), and the previous featured is DELETED server-side rather than
 *   moved into the gallery
 * - An operation failure surfaces an inline error and does NOT mutate state
 * - Gallery cap enforcement: add button hidden + message shown at cap
 * - Section title / description always rendered
 *
 * HOS-122 additions:
 * - Multi-select gallery upload: N files → exactly N addMedia calls / images
 * - Multi-select cap enforcement: rejected up front, nothing uploaded
 * - Promoting a gallery photo to portada calls setFeaturedMedia only (no
 *   re-upload) and moves the old portada into the gallery (HOS-904: in the
 *   SAVED order, re-read from listMedia — see PhotoSection.drag-reorder.test.tsx)
 * - Manual reorder (move up/down) sends the FULL ordered id list (featured +
 *   gallery) to reorderMedia, and boundary buttons are disabled
 * - Drag-and-drop file upload on both the featured slot and the gallery zone
 */

import { DEFAULT_ENTITY_MAX_FILE_SIZE_MB, mbToBytes } from '@repo/media';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    __resetEditorAutoSave,
    getEditorAutoSave
} from '@/components/account/editor-shell/editor-auto-save-signal';
import type { PhotoSectionProps } from '@/components/host/editor/PhotoSection.client';
import { PhotoSection } from '@/components/host/editor/PhotoSection.client';

/**
 * HOS-2429 + HOS-2489: removal asks first through the kit confirm dialog.
 * Clicks the remove control, then answers the real `alertdialog`.
 */
async function removeAndAnswer(control: HTMLElement, answer: 'Eliminar' | 'Cancelar') {
    fireEvent.click(control);
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: answer }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
}

// ---------------------------------------------------------------------------
// Hoisted mocks (vi.hoisted executes before vi.mock factories)
// ---------------------------------------------------------------------------

const {
    mockListMedia,
    mockAddMedia,
    mockAddFeaturedMedia,
    mockRemoveMedia,
    mockSetFeaturedMedia,
    mockReorderMedia,
    mockUpdateMedia,
    mockUploadEntityImage,
    mockAddToast,
    mockRequestLeaveWarning
} = vi.hoisted(() => ({
    mockListMedia: vi.fn(),
    mockAddMedia: vi.fn(),
    mockAddFeaturedMedia: vi.fn(),
    mockRemoveMedia: vi.fn(),
    mockSetFeaturedMedia: vi.fn(),
    mockReorderMedia: vi.fn(),
    mockUpdateMedia: vi.fn(),
    mockUploadEntityImage: vi.fn(),
    mockAddToast: vi.fn(),
    mockRequestLeaveWarning: vi.fn().mockResolvedValue(true)
}));

vi.mock('@/lib/forms/leave-warning-registry', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/forms/leave-warning-registry')>()),
    requestLeaveWarning: mockRequestLeaveWarning
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

// Minimal translation map for keys whose interpolation behavior is under test
// (BETA-98 regression: galleryAlt must interpolate {{index}} via params, not
// via a pre-interpolated fallback string).
const MOCK_TRANSLATIONS: Record<string, string> = {
    'account.listingPhotos.description.accommodation_one':
        'Subí hasta {{cap}} foto de tu alojamiento.',
    'account.listingPhotos.description.accommodation_other':
        'Subí hasta {{cap}} fotos de tu alojamiento.',
    'host.properties.editor.photo.gallery': 'Galería de fotos (máx. {{cap}})',
    'host.properties.editor.photo.galleryAlt': 'Foto {{index}}',
    'host.properties.editor.photo.galleryCapReached_one':
        'Límite de galería alcanzado (máx {{cap}} foto)',
    'host.properties.editor.photo.galleryCapReached_other':
        'Límite de galería alcanzado (máx {{cap}} fotos)'
};

// PARTIAL mock (HOS-724). It used to replace the WHOLE module, which meant any
// new import of a sibling export (`createT`, `SUPPORTED_LOCALES`, ...) anywhere
// in the section's dependency graph resolved to `undefined` and blew the suite
// up at import time — a failure mode with nothing to do with what is under test.
// Only `createTranslations` is overridden; everything else stays real.
vi.mock('@/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    createTranslations: (_locale: string) => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) => {
            const raw = MOCK_TRANSLATIONS[key] ?? fallback ?? key;
            if (!params) {
                return raw;
            }
            return Object.keys(params).reduce(
                (acc, k) => acc.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(params[k])),
                raw
            );
        },
        tPlural: (key: string, count: number, params?: Record<string, unknown>) => {
            const suffixedKey = `${key}_${count === 1 ? 'one' : 'other'}`;
            const raw = MOCK_TRANSLATIONS[suffixedKey] ?? suffixedKey;
            return Object.entries({ ...params, count }).reduce(
                (acc, [k, v]) => acc.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(v)),
                raw
            );
        }
    })
}));

vi.mock('@/components/host/editor/PhotoSection.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_t, prop) => String(prop)
    })
}));

vi.mock('@/lib/logger', () => ({
    webLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}));

vi.mock('@/lib/api/endpoints-protected', () => ({
    listingPhotoAllowanceApi: {
        // HOS-2495: the cap is the listing's photo allowance.
        getAllowance: vi.fn(() =>
            Promise.resolve({
                ok: true,
                data: {
                    limitKey: 'max_photos_per_accommodation',
                    status: 'LIMITED',
                    cap: 50,
                    source: 'EFFECTIVE_SET',
                    used: 0,
                    hiddenCount: 0,
                    coverAllowed: true,
                    breakdown: null
                }
            })
        )
    },
    accommodationMediaApi: {
        listMedia: mockListMedia,
        addMedia: mockAddMedia,
        // HOS-803: the portada uploader registers the cover in ONE request.
        addFeaturedMedia: mockAddFeaturedMedia,
        removeMedia: mockRemoveMedia,
        setFeaturedMedia: mockSetFeaturedMedia,
        reorderMedia: mockReorderMedia,
        updateMedia: mockUpdateMedia
    },
    // protectedMediaApi kept for backward compat (not used by new PhotoSection)
    protectedMediaApi: {
        deleteMedia: vi.fn().mockResolvedValue({ ok: true })
    }
}));

// Mock the upload helper at its source module so PhotoSection picks up the mock
vi.mock('@/lib/media/upload-entity', () => ({
    uploadEntityImage: mockUploadEntityImage
}));

// BETA-144: upload failures now also fire a global toast — mock the store so
// tests can assert on it without depending on the real pub/sub timers.
vi.mock('@/store/toast-store', () => ({
    addToast: mockAddToast
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** The cap the mocked photo allowance answers for this suite (HOS-2495). */
const GALLERY_CAP_UNDER_TEST = 50;

const ACC_ID = 'acc-uuid-123';

const FEATURED_ROW = {
    id: 'media-uuid-featured',
    url: 'https://cdn.example.com/featured.jpg',
    publicId: 'hospeda/accommodations/abc/gallery/img-featured',
    isFeatured: true,
    sortOrder: 0,
    state: 'visible' as const,
    moderationState: 'APPROVED'
};

const GALLERY_ROW_1 = {
    id: 'media-uuid-g1',
    url: 'https://cdn.example.com/gallery1.jpg',
    publicId: 'hospeda/accommodations/abc/gallery/img-g1',
    isFeatured: false,
    sortOrder: 1,
    state: 'visible' as const,
    moderationState: 'APPROVED'
};

const GALLERY_ROW_2 = {
    id: 'media-uuid-g2',
    url: 'https://cdn.example.com/gallery2.jpg',
    publicId: 'hospeda/accommodations/abc/gallery/img-g2',
    isFeatured: false,
    sortOrder: 2,
    state: 'visible' as const,
    moderationState: 'APPROVED'
};

const NEW_ROW = {
    id: 'media-uuid-new',
    url: 'https://cdn.example.com/new.jpg',
    publicId: 'hospeda/accommodations/abc/gallery/img-new',
    isFeatured: false,
    sortOrder: 3,
    state: 'visible' as const,
    moderationState: 'APPROVED'
};

/** Default props — minimal, self-contained. */
const defaultProps: PhotoSectionProps = {
    locale: 'es',
    vertical: 'accommodation',
    listingId: ACC_ID
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Make a resolved listMedia response with featured + gallery rows. */
function makeListOk(rows = [FEATURED_ROW, GALLERY_ROW_1]) {
    return Promise.resolve({ ok: true as const, data: { media: rows } });
}

function makeListEmpty() {
    return Promise.resolve({ ok: true as const, data: { media: [] } });
}

function makeAddOk(row = NEW_ROW) {
    return Promise.resolve({ ok: true as const, data: { media: row } });
}

/**
 * Resolved `addFeaturedMedia` response (HOS-803).
 *
 * Carries `previousFeatured` because the endpoint changes TWO rows: the cover
 * created, and the one it replaced, which the server soft-deletes in the same
 * transaction. `null` when the accommodation had no cover to replace.
 */
function makeAddFeaturedOk(row = NEW_ROW, previousFeaturedId: string | null = null) {
    return Promise.resolve({
        ok: true as const,
        data: {
            media: { ...row, isFeatured: true },
            previousFeatured: previousFeaturedId ? { id: previousFeaturedId } : null
        }
    });
}

function makeRemoveOk() {
    return Promise.resolve({ ok: true as const, data: {} });
}

function makeError(message = 'Server error') {
    return Promise.resolve({
        ok: false as const,
        error: { message, code: 'INTERNAL_ERROR' }
    });
}

function makeUploadOk(url = NEW_ROW.url, publicId = NEW_ROW.publicId) {
    return Promise.resolve({ url, publicId, width: 800, height: 600 });
}

/** Resolved updateMedia response echoing back the row with new text fields. */
function makeUpdateOk(row: Record<string, unknown>) {
    return Promise.resolve({ ok: true as const, data: { media: row } });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PhotoSection (SPEC-204 — self-contained)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Default: empty list (no media in DB)
        mockListMedia.mockReturnValue(makeListEmpty());
    });

    // ── Section structure ──────────────────────────────────────────────────

    describe('section structure', () => {
        it('renders section title', async () => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() =>
                expect(screen.getByText('Portada y galería de fotos')).toBeInTheDocument()
            );
        });

        it('renders section description', async () => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(
                    screen.getByText('Subí hasta 50 fotos de tu alojamiento.')
                ).toBeInTheDocument();
            });
        });

        it('renders the gallery title with the cap read from the shared constant', async () => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByText('Galería de fotos (máx. 50)')).toBeInTheDocument();
            });
        });

        it('renders upload area when no featured image', async () => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(
                    screen.getByText('Arrastrá una imagen o hacé clic para seleccionar')
                ).toBeInTheDocument();
            });
        });

        it('renders the gallery add tile when gallery is empty', async () => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(
                    screen.getByRole('button', { name: 'Agregar fotos a la galería' })
                ).toBeInTheDocument();
            });
        });
    });

    // ── 1. Hydration from listMedia ────────────────────────────────────────

    describe('hydration from listMedia on mount', () => {
        it('calls listMedia with the accommodation id on mount', async () => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(mockListMedia).toHaveBeenCalledWith({ id: ACC_ID });
            });
        });

        it('splits the featured row into the portada slot', async () => {
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW, GALLERY_ROW_1]));
            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                const img = screen.getByAltText('Imagen principal');
                expect(img).toHaveAttribute('src', FEATURED_ROW.url);
            });
        });

        it('splits non-featured rows into the gallery grid', async () => {
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW, GALLERY_ROW_1, GALLERY_ROW_2]));
            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                // 1 featured + 2 gallery = 3 imgs total
                const imgs = screen.getAllByRole('img');
                expect(imgs).toHaveLength(3);
            });
        });

        it('interpolates the gallery alt text index instead of rendering it literally (BETA-98)', async () => {
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW, GALLERY_ROW_1, GALLERY_ROW_2]));
            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                expect(screen.getByAltText('Foto 1')).toBeInTheDocument();
                expect(screen.getByAltText('Foto 2')).toBeInTheDocument();
            });

            // Regression guard: the literal placeholder must never leak into the DOM
            expect(screen.queryByAltText(/\{\{index\}\}/)).not.toBeInTheDocument();
        });

        it('uses SSR initialFeaturedImage for display before listMedia resolves', () => {
            // Keep listMedia pending forever
            mockListMedia.mockReturnValue(new Promise(() => {}));

            const initialFeaturedImage = {
                url: 'https://cdn.example.com/ssr-featured.jpg',
                publicId: 'ssr-featured',
                width: 1920,
                height: 1080
            };

            render(
                <PhotoSection
                    {...defaultProps}
                    initialFeaturedImage={initialFeaturedImage}
                />
            );

            // Rendered synchronously from initial state
            const img = screen.getByAltText('Imagen principal');
            expect(img).toHaveAttribute('src', initialFeaturedImage.url);
        });
    });

    // ── 2. Adding a gallery photo ──────────────────────────────────────────

    describe('adding a gallery photo', () => {
        it('calls addMedia after a successful upload and shows the new item', async () => {
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeAddOk());

            render(<PhotoSection {...defaultProps} />);

            // Wait for hydration
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(galleryInput).toBeEnabled());
            const file = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
            fireEvent.change(galleryInput, { target: { files: [file] } });

            await waitFor(() => {
                expect(mockAddMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    // HOS-2597: the body no longer carries `moderationState` —
                    // the server decides the moderation state.
                    body: expect.objectContaining({
                        url: NEW_ROW.url,
                        publicId: NEW_ROW.publicId
                    })
                });
            });

            // New gallery image appears
            await waitFor(() => {
                const imgs = screen.getAllByRole('img');
                const urls = imgs.map((i) => i.getAttribute('src'));
                expect(urls).toContain(NEW_ROW.url);
            });
            expect(mockRequestLeaveWarning).not.toHaveBeenCalled();
        });

        it('does NOT mutate gallery state when addMedia fails', async () => {
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeError('quota exceeded'));

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(galleryInput).toBeEnabled());
            const file = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
            fireEvent.change(galleryInput, { target: { files: [file] } });

            await waitFor(() => {
                // HOS-1218: the API's `message` is log text; the UI shows localized copy.
                expect(
                    screen.getByText('No se pudo guardar la imagen en la base de datos')
                ).toBeInTheDocument();
                expect(screen.queryByText('quota exceeded')).not.toBeInTheDocument();
            });

            // No gallery images should appear
            expect(screen.queryAllByRole('img')).toHaveLength(0);

            // BETA-144: the failure is ALSO surfaced via the global toast store,
            // so it's visible even if the user is scrolled away from the inline
            // error at the top of the editor.
            expect(mockAddToast).toHaveBeenCalledWith({
                type: 'error',
                message: 'No se pudo guardar la imagen en la base de datos'
            });
        });
    });

    // ── 3. Removing a gallery photo ────────────────────────────────────────

    describe('removing a gallery photo', () => {
        it('calls removeMedia with the gallery item id and removes it from state', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1, GALLERY_ROW_2]));
            mockRemoveMedia.mockReturnValue(makeRemoveOk());

            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                const imgs = screen.getAllByRole('img');
                expect(imgs).toHaveLength(2);
            });

            const removeButtons = screen.getAllByRole('button', { name: 'Eliminar' });
            await removeAndAnswer(removeButtons[0] as HTMLElement, 'Eliminar');

            await waitFor(() => {
                expect(mockRemoveMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    mediaId: GALLERY_ROW_1.id
                });
            });

            await waitFor(() => {
                const imgs = screen.getAllByRole('img');
                expect(imgs).toHaveLength(1);
                expect(imgs[0]).toHaveAttribute('src', GALLERY_ROW_2.url);
            });
            expect(mockRequestLeaveWarning).not.toHaveBeenCalled();
        });

        it('opens ONE confirmation when the remove button is double-clicked (HOS-2429)', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1, GALLERY_ROW_2]));
            mockRemoveMedia.mockReturnValue(makeRemoveOk());

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));

            const button = screen.getAllByRole('button', { name: 'Eliminar' })[0] as HTMLElement;
            fireEvent.click(button);
            fireEvent.click(button);

            await screen.findByRole('alertdialog');
            expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
            fireEvent.click(
                within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancelar' })
            );
            await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
            expect(mockRemoveMedia).not.toHaveBeenCalled();
        });

        it('asks for confirmation and deletes nothing when the user cancels (HOS-2429)', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1, GALLERY_ROW_2]));
            mockRemoveMedia.mockReturnValue(makeRemoveOk());

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));

            await removeAndAnswer(
                screen.getAllByRole('button', { name: 'Eliminar' })[0] as HTMLElement,
                'Cancelar'
            );

            expect(mockRemoveMedia).not.toHaveBeenCalled();
            expect(screen.getAllByRole('img')).toHaveLength(2);
        });

        it('does NOT remove the item from state when removeMedia fails', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1]));
            mockRemoveMedia.mockReturnValue(makeError('remove failed'));

            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                expect(screen.getAllByRole('img')).toHaveLength(1);
            });

            await removeAndAnswer(screen.getByRole('button', { name: 'Eliminar' }), 'Eliminar');

            await waitFor(() => {
                expect(screen.getByText('remove failed')).toBeInTheDocument();
            });

            // Image stays in state
            expect(screen.getAllByRole('img')).toHaveLength(1);
        });
    });

    // ── 4. Setting a new featured image ────────────────────────────────────

    describe('setting a new featured (portada)', () => {
        it('calls upload → addFeaturedMedia in ONE request and updates the portada slot', async () => {
            // Start with no featured, one gallery
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1]));
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddFeaturedMedia.mockReturnValue(makeAddFeaturedOk());

            render(<PhotoSection {...defaultProps} />);

            // Wait for hydration — no featured yet
            await waitFor(() => {
                expect(
                    screen.getByText('Arrastrá una imagen o hacé clic para seleccionar')
                ).toBeInTheDocument();
            });

            const featuredInput = document.querySelector(
                '#featured-image-input'
            ) as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(featuredInput).toBeEnabled());
            const file = new File(['img'], 'portada.jpg', { type: 'image/jpeg' });
            fireEvent.change(featuredInput, { target: { files: [file] } });

            await waitFor(() => {
                expect(mockAddFeaturedMedia).toHaveBeenCalledTimes(1);
            });

            // Read the call rather than matching it with `objectContaining`,
            // which is blind to a MISSING key — and "missing" is exactly what
            // the assertion below is about.
            const [arg] = mockAddFeaturedMedia.mock.calls[0] as [
                { id: string; body: Record<string, unknown> }
            ];
            expect(arg.id).toBe(ACC_ID);
            expect(arg.body.url).toBe(NEW_ROW.url);
            // The client never claims the outcome: which kind of row this
            // becomes is the endpoint's decision, not the payload's.
            expect('isFeatured' in arg.body).toBe(false);

            // The old chain must be GONE, not merely bypassed. A positive-only
            // assertion would stay green if someone reinstated addMedia +
            // setFeaturedMedia alongside the new call — and that first request
            // is precisely what the plan cap used to refuse.
            expect(mockAddMedia).not.toHaveBeenCalled();
            expect(mockSetFeaturedMedia).not.toHaveBeenCalled();

            // The portada slot now shows the new image
            await waitFor(() => {
                const img = screen.getByAltText('Imagen principal');
                expect(img).toHaveAttribute('src', NEW_ROW.url);
            });
        });

        it('does NOT move the previous portada into the gallery — the server deleted it', async () => {
            // This assertion is INVERTED from what it used to be, and the
            // inversion is the feature (HOS-803). Promoting a gallery photo
            // still demotes the old cover into the gallery; uploading a NEW
            // one soft-deletes it instead, which is what makes the swap
            // quota-neutral. Appending it here would leave a photo on screen
            // that no longer exists.
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW]));
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddFeaturedMedia.mockReturnValue(makeAddFeaturedOk(NEW_ROW, FEATURED_ROW.id));

            render(<PhotoSection {...defaultProps} />);

            // Wait for featured to show (portada slot)
            await waitFor(() => {
                expect(screen.getByAltText('Imagen principal')).toHaveAttribute(
                    'src',
                    FEATURED_ROW.url
                );
            });

            const featuredInput = document.querySelector(
                '#featured-image-input'
            ) as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(featuredInput).toBeEnabled());
            const file = new File(['img'], 'new-portada.jpg', { type: 'image/jpeg' });
            fireEvent.change(featuredInput, { target: { files: [file] } });

            // After the op completes: new portada is in the featured slot
            await waitFor(() => {
                expect(screen.getByAltText('Imagen principal')).toHaveAttribute('src', NEW_ROW.url);
            });

            // And the OLD portada is nowhere on screen — not in the grid, not
            // anywhere. The server deleted that row.
            const urls = screen.getAllByRole('img').map((i) => i.getAttribute('src'));
            expect(urls).not.toContain(FEATURED_ROW.url);
        });

        it('surfaces an inline error and keeps state when addFeaturedMedia fails', async () => {
            // There is no second request to fail any more: the cover upload is
            // one call, so this is the only failure the portada path has.
            mockListMedia.mockReturnValue(makeListOk([]));
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddFeaturedMedia.mockReturnValue(makeError('featured op failed'));

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const featuredInput = document.querySelector(
                '#featured-image-input'
            ) as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(featuredInput).toBeEnabled());
            const file = new File(['img'], 'portada.jpg', { type: 'image/jpeg' });
            fireEvent.change(featuredInput, { target: { files: [file] } });

            await waitFor(() => {
                expect(
                    screen.getByText('No se pudo guardar la imagen en la base de datos')
                ).toBeInTheDocument();
                expect(screen.queryByText('featured op failed')).not.toBeInTheDocument();
            });

            // No featured image in slot
            expect(screen.queryByAltText('Imagen principal')).not.toBeInTheDocument();

            // BETA-144: toast mirrors the inline error
            expect(mockAddToast).toHaveBeenCalledWith({
                type: 'error',
                message: 'No se pudo guardar la imagen en la base de datos'
            });
        });
    });

    // ── 5. Gallery cap enforcement ─────────────────────────────────────────

    describe('gallery cap enforcement', () => {
        const GALLERY_CAP = GALLERY_CAP_UNDER_TEST;

        it('hides the add (+) button when gallery is at the cap', async () => {
            const fullGallery = Array.from({ length: GALLERY_CAP }, (_, i) => ({
                ...GALLERY_ROW_1,
                id: `g-${i}`,
                url: `https://cdn.example.com/g${i}.jpg`,
                publicId: `gallery/g${i}`
            }));
            mockListMedia.mockReturnValue(makeListOk(fullGallery));

            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                expect(screen.getAllByRole('img')).toHaveLength(GALLERY_CAP);
                expect(
                    screen.queryByRole('button', { name: 'Agregar fotos a la galería' })
                ).toBeNull();
            });
        });

        it('shows a cap-reached message when gallery is full', async () => {
            const fullGallery = Array.from({ length: GALLERY_CAP }, (_, i) => ({
                ...GALLERY_ROW_1,
                id: `g-${i}`,
                url: `https://cdn.example.com/g${i}.jpg`,
                publicId: `gallery/g${i}`
            }));
            mockListMedia.mockReturnValue(makeListOk(fullGallery));

            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                expect(
                    screen.getByText((c) => c.includes('Límite de galería alcanzado'))
                ).toBeInTheDocument();
            });
        });

        it('shows the add (+) button when gallery is below the cap', async () => {
            mockListMedia.mockReturnValue(makeListEmpty());
            render(<PhotoSection {...defaultProps} />);

            await waitFor(() => {
                expect(
                    screen.getByRole('button', { name: 'Agregar fotos a la galería' })
                ).toBeInTheDocument();
            });
        });
    });

    // ── 6. File-size validation (HOS-322) ──────────────────────────────────

    describe('file-size validation (HOS-322)', () => {
        /** A file of an exact byte length, shaped like a JPEG. */
        const fileOfBytes = (bytes: number): File =>
            new File([new Uint8Array(new ArrayBuffer(bytes))], 'phone-photo.jpg', {
                type: 'image/jpeg'
            });

        const CAP_BYTES = mbToBytes(DEFAULT_ENTITY_MAX_FILE_SIZE_MB);

        const selectGalleryFile = async (file: File): Promise<void> => {
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());
            const input = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves, so wait before firing the change.
            await waitFor(() => expect(input).toBeEnabled());
            fireEvent.change(input, { target: { files: [file] } });
        };

        it('accepts a photo well above the old 5 MB ceiling', async () => {
            // The reported bug: an ordinary mid-range phone photo was rejected
            // before it ever left the browser. Sized relative to the cap so
            // this keeps meaning "comfortably inside the limit" if it moves.
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeAddOk());

            await selectGalleryFile(fileOfBytes(CAP_BYTES - mbToBytes(1)));

            await waitFor(() => expect(mockUploadEntityImage).toHaveBeenCalled());
            expect(mockAddToast).not.toHaveBeenCalled();
        });

        it('accepts a photo weighing exactly the cap', async () => {
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeAddOk());

            await selectGalleryFile(fileOfBytes(CAP_BYTES));

            await waitFor(() => expect(mockUploadEntityImage).toHaveBeenCalled());
        });

        it('rejects a photo one byte over the cap without uploading', async () => {
            await selectGalleryFile(fileOfBytes(CAP_BYTES + 1));

            await waitFor(() => expect(mockAddToast).toHaveBeenCalled());
            expect(mockUploadEntityImage).not.toHaveBeenCalled();
        });

        it('states the real limit in the hint shown before a file is chosen', async () => {
            // Round-1 review caught this exact gap: the rejection message was
            // interpolated while the hint the host reads FIRST still said a
            // flat "5MB". The hint is the one that changes behaviour — an owner
            // who reads it never attempts the photo.
            mockListMedia.mockReturnValue(makeListEmpty());
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            // The cover dropzone and the gallery Field each state the cap.
            const hints = screen.getAllByText(
                (content) => content.includes('máx.') && content.includes('MB')
            );
            expect(hints.length).toBeGreaterThan(0);
            for (const hint of hints) {
                expect(hint.textContent).toContain(String(DEFAULT_ENTITY_MAX_FILE_SIZE_MB));
                expect(hint.textContent).not.toContain('{{');
            }
        });

        it('states the real limit in the rejection message', async () => {
            // The message used to say a flat "5MB" regardless of what the
            // server actually enforced. It must name the cap in force.
            await selectGalleryFile(fileOfBytes(CAP_BYTES + 1));

            await waitFor(() => expect(mockAddToast).toHaveBeenCalled());
            const message = mockAddToast.mock.calls[0]?.[0]?.message as string;
            expect(message).toContain(String(DEFAULT_ENTITY_MAX_FILE_SIZE_MB));
        });
    });

    // ── 7. Multi-select gallery upload (HOS-122) ───────────────────────────

    describe('multi-select gallery upload (HOS-122)', () => {
        it('uploads exactly N files for an N-file selection — not N+1, not 1', async () => {
            mockListMedia.mockReturnValue(makeListEmpty());
            mockUploadEntityImage
                .mockReturnValueOnce(
                    makeUploadOk('https://cdn.example.com/multi-1.jpg', 'g/multi-1')
                )
                .mockReturnValueOnce(
                    makeUploadOk('https://cdn.example.com/multi-2.jpg', 'g/multi-2')
                )
                .mockReturnValueOnce(
                    makeUploadOk('https://cdn.example.com/multi-3.jpg', 'g/multi-3')
                );
            mockAddMedia
                .mockReturnValueOnce(
                    makeAddOk({
                        ...NEW_ROW,
                        id: 'media-multi-1',
                        url: 'https://cdn.example.com/multi-1.jpg'
                    })
                )
                .mockReturnValueOnce(
                    makeAddOk({
                        ...NEW_ROW,
                        id: 'media-multi-2',
                        url: 'https://cdn.example.com/multi-2.jpg'
                    })
                )
                .mockReturnValueOnce(
                    makeAddOk({
                        ...NEW_ROW,
                        id: 'media-multi-3',
                        url: 'https://cdn.example.com/multi-3.jpg'
                    })
                );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(galleryInput).toBeEnabled());
            expect(galleryInput).toHaveAttribute('multiple');

            const files = [
                new File(['a'], 'a.jpg', { type: 'image/jpeg' }),
                new File(['b'], 'b.jpg', { type: 'image/jpeg' }),
                new File(['c'], 'c.jpg', { type: 'image/jpeg' })
            ];
            fireEvent.change(galleryInput, { target: { files } });

            await waitFor(() => expect(mockAddMedia).toHaveBeenCalledTimes(3));
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(3));
        });

        it('rejects a selection that would exceed the remaining gallery slots, before uploading anything', async () => {
            const cap = GALLERY_CAP_UNDER_TEST;
            const nearFullGallery = Array.from({ length: cap - 2 }, (_, i) => ({
                ...GALLERY_ROW_1,
                id: `g-${i}`,
                url: `https://cdn.example.com/g${i}.jpg`,
                publicId: `gallery/g${i}`
            }));
            mockListMedia.mockReturnValue(makeListOk(nearFullGallery));

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(cap - 2));

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(galleryInput).toBeEnabled());
            const files = [
                new File(['a'], 'a.jpg', { type: 'image/jpeg' }),
                new File(['b'], 'b.jpg', { type: 'image/jpeg' }),
                new File(['c'], 'c.jpg', { type: 'image/jpeg' })
            ];
            fireEvent.change(galleryInput, { target: { files } });

            await waitFor(() => expect(mockAddToast).toHaveBeenCalled());
            expect(mockUploadEntityImage).not.toHaveBeenCalled();
            expect(mockAddMedia).not.toHaveBeenCalled();
        });

        it('switches the native picker back to single-file mode when only one slot remains', async () => {
            const cap = GALLERY_CAP_UNDER_TEST;
            const nearFullGallery = Array.from({ length: cap - 1 }, (_, i) => ({
                ...GALLERY_ROW_1,
                id: `g-${i}`,
                url: `https://cdn.example.com/g${i}.jpg`,
                publicId: `gallery/g${i}`
            }));
            mockListMedia.mockReturnValue(makeListOk(nearFullGallery));

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(cap - 1));

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            expect(galleryInput).not.toHaveAttribute('multiple');
        });
    });

    // ── 8. Promoting a gallery photo to portada (HOS-122) ───────────────────

    describe('promoting a gallery photo to portada (HOS-122)', () => {
        it('calls setFeaturedMedia with the existing mediaId and does NOT re-upload', async () => {
            const promotedRow = { ...GALLERY_ROW_1, isFeatured: true };
            // HOS-904: after promoting, the section re-reads the list, so the
            // second `listMedia` answers with the saved post-promotion state.
            mockListMedia
                .mockReturnValueOnce(makeListOk([FEATURED_ROW, GALLERY_ROW_1]))
                .mockReturnValue(makeListOk([{ ...FEATURED_ROW, isFeatured: false }, promotedRow]));
            mockSetFeaturedMedia.mockReturnValue(
                Promise.resolve({ ok: true as const, data: { media: promotedRow } })
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByAltText('Imagen principal')).toHaveAttribute(
                    'src',
                    FEATURED_ROW.url
                );
            });

            const promoteButton = screen.getByLabelText('Usar foto 1 como portada');
            fireEvent.click(promoteButton);

            await waitFor(() => {
                expect(mockSetFeaturedMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    mediaId: GALLERY_ROW_1.id
                });
            });
            expect(mockUploadEntityImage).not.toHaveBeenCalled();
            expect(mockAddMedia).not.toHaveBeenCalled();

            await waitFor(() => {
                expect(screen.getByAltText('Imagen principal')).toHaveAttribute(
                    'src',
                    GALLERY_ROW_1.url
                );
            });

            // Old portada moved into the gallery
            await waitFor(() => {
                const imgs = screen.getAllByRole('img');
                const urls = imgs.map((i) => i.getAttribute('src'));
                expect(urls).toContain(FEATURED_ROW.url);
            });
        });

        it('promotes at the gallery cap and keeps the demoted cover in the gallery', async () => {
            const galleryAtCap = Array.from({ length: 50 }, (_, index) => ({
                ...GALLERY_ROW_1,
                id: `gallery-${index}`,
                url: `https://cdn.example.com/gallery-${index}.jpg`,
                sortOrder: index
            }));
            const promotedRow = { ...galleryAtCap[0]!, isFeatured: true };
            mockListMedia
                .mockReturnValueOnce(makeListOk([FEATURED_ROW, ...galleryAtCap]))
                .mockReturnValue(
                    makeListOk([
                        { ...FEATURED_ROW, isFeatured: false },
                        promotedRow,
                        ...galleryAtCap.slice(1)
                    ])
                );
            mockSetFeaturedMedia.mockResolvedValue({
                ok: true as const,
                data: { media: promotedRow }
            });

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(51));

            fireEvent.click(screen.getByLabelText('Usar foto 1 como portada'));

            await waitFor(() =>
                expect(mockSetFeaturedMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    mediaId: 'gallery-0'
                })
            );
            await waitFor(() => {
                expect(screen.getAllByRole('img')).toHaveLength(51);
                expect(screen.getByAltText('Imagen principal')).toHaveAttribute(
                    'src',
                    promotedRow.url
                );
                expect(
                    screen
                        .getAllByRole('img')
                        .some((image) => image.getAttribute('src') === FEATURED_ROW.url)
                ).toBe(true);
            });
            expect(mockAddToast).not.toHaveBeenCalled();
        });
    });

    // ── 9. Manual reordering (HOS-122) ──────────────────────────────────────

    describe('manual reordering (HOS-122)', () => {
        it('sends the full ordered id list (featured + gallery) with the new order on move-down', async () => {
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW, GALLERY_ROW_1, GALLERY_ROW_2]));
            const reorderedRows = [FEATURED_ROW, GALLERY_ROW_2, GALLERY_ROW_1];
            mockReorderMedia.mockReturnValue(
                Promise.resolve({ ok: true as const, data: { media: reorderedRows } })
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(3));

            const moveDownButton = screen.getByLabelText('Mover foto 1 hacia abajo');
            fireEvent.click(moveDownButton);

            await waitFor(() => {
                expect(mockReorderMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    orderedIds: [FEATURED_ROW.id, GALLERY_ROW_2.id, GALLERY_ROW_1.id]
                });
            });
            expect(mockRequestLeaveWarning).not.toHaveBeenCalled();
        });

        it('disables move-up on the first item and move-down on the last item', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1, GALLERY_ROW_2]));
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));

            expect(screen.getByLabelText('Mover foto 1 hacia arriba')).toBeDisabled();
            expect(screen.getByLabelText('Mover foto 2 hacia abajo')).toBeDisabled();
            expect(screen.getByLabelText('Mover foto 1 hacia abajo')).not.toBeDisabled();
            expect(screen.getByLabelText('Mover foto 2 hacia arriba')).not.toBeDisabled();
        });

        it('does NOT mutate the gallery order when reorderMedia fails', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1, GALLERY_ROW_2]));
            mockReorderMedia.mockReturnValue(makeError('reorder failed'));

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));

            const moveDownButton = screen.getByLabelText('Mover foto 1 hacia abajo');
            fireEvent.click(moveDownButton);

            await waitFor(() => expect(screen.getByText('reorder failed')).toBeInTheDocument());

            const imgs = screen.getAllByRole('img');
            expect(imgs[0]).toHaveAttribute('src', GALLERY_ROW_1.url);
            expect(imgs[1]).toHaveAttribute('src', GALLERY_ROW_2.url);
        });
    });

    // ── 10. Drag-and-drop upload (HOS-122) ──────────────────────────────────

    describe('drag-and-drop upload (HOS-122)', () => {
        it('uploads a file dropped onto the featured slot', async () => {
            mockListMedia.mockReturnValue(makeListEmpty());
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddFeaturedMedia.mockReturnValue(makeAddFeaturedOk());

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(
                    screen.getByText('Arrastrá una imagen o hacé clic para seleccionar')
                ).toBeInTheDocument();
            });

            const dropZone = screen
                .getByText('Arrastrá una imagen o hacé clic para seleccionar')
                .closest('button');
            expect(dropZone).not.toBeNull();

            const file = new File(['img'], 'dropped.jpg', { type: 'image/jpeg' });
            fireEvent.drop(dropZone as HTMLElement, { dataTransfer: { files: [file] } });

            await waitFor(() => {
                expect(mockAddFeaturedMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    body: expect.objectContaining({ url: NEW_ROW.url })
                });
            });

            // Dropping on the portada slot must take the cover path, not the
            // gallery one — the gallery call is what the plan cap refuses.
            expect(mockAddMedia).not.toHaveBeenCalled();
        });

        it('uploads a file dropped onto the gallery add zone', async () => {
            mockListMedia.mockReturnValue(makeListEmpty());
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeAddOk());

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const galleryDropZone = screen.getByRole('button', {
                name: 'Agregar fotos a la galería'
            });
            const file = new File(['img'], 'dropped-gallery.jpg', { type: 'image/jpeg' });
            fireEvent.drop(galleryDropZone, { dataTransfer: { files: [file] } });

            await waitFor(() => {
                expect(mockAddMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    body: expect.objectContaining({ url: NEW_ROW.url })
                });
            });
        });
    });

    // ── 11. Correcting photo text metadata (HOS-125) ────────────────────────

    describe('editing photo text metadata (HOS-125)', () => {
        it("writing a new alt on a gallery photo calls updateMedia with that photo's id", async () => {
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW, GALLERY_ROW_1, GALLERY_ROW_2]));
            mockUpdateMedia.mockReturnValue(
                makeUpdateOk({ ...GALLERY_ROW_1, alt: 'Living con sofá' })
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(3));

            fireEvent.click(screen.getByLabelText('Editar textos de la foto 1'));
            fireEvent.change(screen.getByLabelText('¿Qué muestra la foto?'), {
                target: { value: 'Living con sofá' }
            });
            fireEvent.click(screen.getByText('Guardar'));

            await waitFor(() => {
                expect(mockUpdateMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    mediaId: GALLERY_ROW_1.id,
                    body: {
                        alt: 'Living con sofá',
                        caption: null,
                        description: null,
                        attribution: null
                    }
                });
            });

            // Reflects the corrected alt on the thumbnail
            await waitFor(() => {
                expect(screen.getByAltText('Living con sofá')).toBeInTheDocument();
            });
            expect(screen.queryByLabelText('¿Qué muestra la foto?')).not.toBeInTheDocument();
        });

        it('correcting an existing alt replaces it, and leaves the other gallery photo untouched', async () => {
            const galleryWithAlt = { ...GALLERY_ROW_1, alt: 'texto viejo con error' };
            mockListMedia.mockReturnValue(makeListOk([galleryWithAlt, GALLERY_ROW_2]));
            mockUpdateMedia.mockReturnValue(
                makeUpdateOk({ ...galleryWithAlt, alt: 'Dormitorio con cama matrimonial' })
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByAltText('texto viejo con error')).toBeInTheDocument();
            });

            fireEvent.click(screen.getByLabelText('Editar textos de la foto 1'));
            const altField = screen.getByLabelText('¿Qué muestra la foto?') as HTMLTextAreaElement;
            expect(altField.value).toBe('texto viejo con error');

            fireEvent.change(altField, { target: { value: 'Dormitorio con cama matrimonial' } });
            fireEvent.click(screen.getByText('Guardar'));

            await waitFor(() => {
                expect(mockUpdateMedia).toHaveBeenCalledTimes(1);
                expect(mockUpdateMedia).toHaveBeenCalledWith(
                    expect.objectContaining({ mediaId: galleryWithAlt.id })
                );
            });

            // Old text is gone, new text is shown
            await waitFor(() => {
                expect(screen.queryByAltText('texto viejo con error')).not.toBeInTheDocument();
                expect(screen.getByAltText('Dormitorio con cama matrimonial')).toBeInTheDocument();
            });

            // The second photo's row was never targeted by updateMedia
            expect(mockUpdateMedia).not.toHaveBeenCalledWith(
                expect.objectContaining({ mediaId: GALLERY_ROW_2.id })
            );
        });

        it('editing the portada targets only its own mediaId, not any gallery photo', async () => {
            mockListMedia.mockReturnValue(makeListOk([FEATURED_ROW, GALLERY_ROW_1]));
            mockUpdateMedia.mockReturnValue(
                makeUpdateOk({ ...FEATURED_ROW, alt: 'Portada corregida' })
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByAltText('Imagen principal')).toHaveAttribute(
                    'src',
                    FEATURED_ROW.url
                );
            });

            fireEvent.click(screen.getByLabelText('Editar textos de la portada'));
            fireEvent.change(screen.getByLabelText('¿Qué muestra la foto?'), {
                target: { value: 'Portada corregida' }
            });
            fireEvent.click(screen.getByText('Guardar'));

            await waitFor(() => {
                expect(mockUpdateMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    mediaId: FEATURED_ROW.id,
                    body: {
                        alt: 'Portada corregida',
                        caption: null,
                        description: null,
                        attribution: null
                    }
                });
            });
            expect(mockUpdateMedia).not.toHaveBeenCalledWith(
                expect.objectContaining({ mediaId: GALLERY_ROW_1.id })
            );
        });

        it('clearing a filled field sends null, not an empty string, to updateMedia', async () => {
            const galleryWithFields = {
                ...GALLERY_ROW_1,
                alt: 'texto existente',
                caption: 'epígrafe existente'
            };
            mockListMedia.mockReturnValue(makeListOk([galleryWithFields]));
            mockUpdateMedia.mockReturnValue(
                makeUpdateOk({ ...galleryWithFields, alt: undefined, caption: undefined })
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));

            fireEvent.click(screen.getByLabelText('Editar textos de la foto 1'));
            fireEvent.change(screen.getByLabelText('¿Qué muestra la foto?'), {
                target: { value: '' }
            });
            fireEvent.change(screen.getByLabelText('Epígrafe (opcional)'), {
                target: { value: '' }
            });
            fireEvent.click(screen.getByText('Guardar'));

            await waitFor(() => {
                expect(mockUpdateMedia).toHaveBeenCalledWith({
                    id: ACC_ID,
                    mediaId: galleryWithFields.id,
                    body: { alt: null, caption: null, description: null, attribution: null }
                });
            });

            const call = mockUpdateMedia.mock.calls[0]?.[0] as { body: Record<string, unknown> };
            expect(call.body.alt).not.toBe('');
            expect(call.body.caption).not.toBe('');
        });

        it('rejects a too-short caption client-side and never calls updateMedia', async () => {
            mockListMedia.mockReturnValue(makeListOk([GALLERY_ROW_1]));

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));

            fireEvent.click(screen.getByLabelText('Editar textos de la foto 1'));
            fireEvent.change(screen.getByLabelText('Epígrafe (opcional)'), {
                target: { value: 'ab' }
            });
            fireEvent.click(screen.getByText('Guardar'));

            await waitFor(() => {
                expect(
                    screen.getByText('El epígrafe debe tener al menos 3 caracteres, o dejalo vacío')
                ).toBeInTheDocument();
            });
            expect(mockUpdateMedia).not.toHaveBeenCalled();
        });

        it('surfaces an inline error and keeps the old text when updateMedia fails', async () => {
            mockListMedia.mockReturnValue(
                makeListOk([{ ...GALLERY_ROW_1, alt: 'texto original' }])
            );
            mockUpdateMedia.mockReturnValue(
                makeError('No se pudieron guardar los datos de la foto')
            );

            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => {
                expect(screen.getByAltText('texto original')).toBeInTheDocument();
            });

            fireEvent.click(screen.getByLabelText('Editar textos de la foto 1'));
            fireEvent.change(screen.getByLabelText('¿Qué muestra la foto?'), {
                target: { value: 'texto que no se guarda' }
            });
            fireEvent.click(screen.getByText('Guardar'));

            await waitFor(() => {
                expect(
                    screen.getByText('No se pudieron guardar los datos de la foto')
                ).toBeInTheDocument();
            });

            // Thumbnail still shows the OLD alt — state was not mutated on failure
            expect(screen.getByAltText('texto original')).toBeInTheDocument();
        });
    });
});

// ── HOS-637: portada preview must be Cloudinary-transformed ────────────────

describe('PhotoSection — HOS-637 portada thumbnail transform', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('requests a Cloudinary-transformed portada preview, not the original upload', async () => {
        const cloudinaryFeaturedRow = {
            ...FEATURED_ROW,
            url: 'https://res.cloudinary.com/hospeda/image/upload/v1699999999/hospeda/prod/accommodation-x/original.jpg'
        };
        mockListMedia.mockReturnValue(makeListOk([cloudinaryFeaturedRow]));

        render(<PhotoSection {...defaultProps} />);

        await waitFor(() => {
            const img = screen.getByAltText('Imagen principal') as HTMLImageElement;
            expect(img.src).not.toBe(cloudinaryFeaturedRow.url);
            expect(img.src).toContain('/upload/w_400,h_300,c_fill');
            expect(img.src).toContain('q_auto');
            expect(img.src).toContain('f_auto');
        });
    });
    // ── Shell auto-save chip (HOS-2489) ────────────────────────────────

    describe('reports uploads to the shell chip (HOS-2489)', () => {
        beforeEach(() => {
            __resetEditorAutoSave();
        });

        it('ends a successful gallery upload on «saved»', async () => {
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeAddOk());
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(galleryInput).toBeEnabled());
            const file = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
            fireEvent.change(galleryInput, { target: { files: [file] } });

            await waitFor(() => expect(getEditorAutoSave().status).toBe('saved'));
        });

        it('ends a refused gallery upload on «error»', async () => {
            mockUploadEntityImage.mockReturnValue(makeUploadOk());
            mockAddMedia.mockReturnValue(makeError('add failed'));
            render(<PhotoSection {...defaultProps} />);
            await waitFor(() => expect(mockListMedia).toHaveBeenCalled());

            const galleryInput = document.querySelector('#gallery-image-input') as HTMLInputElement;
            // The input stays disabled until the media list resolves.
            await waitFor(() => expect(galleryInput).toBeEnabled());
            const file = new File(['img'], 'photo.jpg', { type: 'image/jpeg' });
            fireEvent.change(galleryInput, { target: { files: [file] } });

            await waitFor(() => expect(getEditorAutoSave().status).toBe('error'));
        });
    });
});
