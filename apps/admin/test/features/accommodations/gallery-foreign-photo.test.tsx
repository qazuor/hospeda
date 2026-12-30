/**
 * HOS-4528: the panel could not add or replace photos of somebody else's accommodation. It sent
 * `moderationState: APPROVED`, which the API refuses (403) to whoever is not the owner. The
 * server decides the state, and the screen says so when the photo is left pending.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GalleryManager } from '@/features/accommodations/components/GalleryManager';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-media-upload', () => ({
    useMediaUpload: () => ({
        uploadEntityImage: {
            mutateAsync: async () => ({
                url: 'https://res.cloudinary.com/demo/image/upload/new.jpg',
                publicId: 'new'
            }),
            isPending: false
        }
    })
}));

const NOTICE = /queda pendiente de aprobación/;
const posts: { readonly path: string; readonly body: Record<string, unknown> }[] = [];
let isOwn = false;

beforeEach(() => {
    posts.length = 0;
    vi.stubEnv('VITE_API_URL', 'http://api.test');
    // Answers as the API does: only an owner may send a verdict.
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
            if (init?.method !== 'POST')
                return Response.json({ success: true, data: { media: [] } });
            const body = JSON.parse(String(init.body));
            posts.push({ path: new URL(url).pathname, body });
            if (!isOwn && body.moderationState)
                return Response.json(
                    { success: false, error: { code: 'FORBIDDEN', message: 'Action 15' } },
                    { status: 403 }
                );
            const moderationState = isOwn ? 'APPROVED' : 'PENDING';
            return Response.json(
                { success: true, data: { media: { id: 'new', moderationState } } },
                { status: 201 }
            );
        })
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

async function upload(index: number) {
    const { container } = renderWithProviders(<GalleryManager accommodationId="acc-1" />);
    await waitFor(() => expect(container.querySelectorAll('input[type="file"]')).toHaveLength(2));
    const input = container.querySelectorAll('input[type="file"]')[index];
    if (!input) throw new Error('Missing file input');
    fireEvent.change(input, {
        target: { files: [new File(['x'], 'photo.jpg', { type: 'image/jpeg' })] }
    });
    await waitFor(() => expect(posts).toHaveLength(1));
}

it.each([
    ['the cover', 0, '/media/featured'],
    ['a gallery photo', 1, '/media']
])('adds %s to a foreign accommodation and says it is pending', async (_name, index, path) => {
    isOwn = false;
    await upload(index);
    expect(await screen.findByText(NOTICE)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(posts[0]?.path.endsWith(path)).toBe(true);
    expect(posts[0]?.body).not.toHaveProperty('moderationState');
});

it.each([0, 1])('says nothing when the server approves the photo (input %i)', async (index) => {
    isOwn = true;
    await upload(index);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(2));
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
