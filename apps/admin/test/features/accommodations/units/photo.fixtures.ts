/** A visible photo of a listing as the admin routes answer it. */
export const buildPhoto = ({
    id,
    accommodationId,
    alt,
    sortOrder
}: {
    readonly id: string;
    readonly accommodationId: string;
    readonly alt: string;
    readonly sortOrder: number;
}) => ({
    id,
    accommodationId,
    url: `https://res.cloudinary.com/demo/image/upload/${alt}.jpg`,
    alt,
    caption: null,
    description: null,
    publicId: alt,
    moderationState: 'APPROVED',
    isFeatured: false,
    isCoverProposal: false,
    sortOrder,
    state: 'visible',
    archivedAt: null,
    attribution: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    createdById: null,
    updatedById: null,
    deletedById: null
});
