import { accommodationModel, experienceModel, venueModel } from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { evaluateListingsPublishCompleteness } from './listing-publish-completeness-batch';

const PAGE_SIZE = 100;

async function readIncompleteLinks({
    readPage,
    getHub
}: {
    readonly readPage: (page: number) => Promise<{
        readonly total: number;
        readonly incomplete: ReadonlyMap<string, readonly string[]>;
    }>;
    readonly getHub: (id: string) => string;
}): Promise<readonly string[]> {
    const links: string[] = [];
    for (let page = 1; ; page++) {
        const { total, incomplete } = await readPage(page);
        for (const id of incomplete.keys()) links.push(getHub(id));
        if (page * PAGE_SIZE >= total) return links;
    }
}

/** Finds editor links for owned drafts failing the existing publication requirements. */
export async function findIncompleteDrafts({
    userId
}: {
    readonly userId: string;
}): Promise<readonly string[]> {
    const where = {
        ownerId: userId,
        publicationStatus: PublicationStatusEnum.DRAFT,
        deletedAt: null
    };
    const options = (page: number) => ({ page, pageSize: PAGE_SIZE, sortBy: 'id' });
    const groups = await Promise.all([
        readIncompleteLinks({
            getHub: (id) => `/mi-cuenta/propiedades/${id}/editar`,
            readPage: async (page) => {
                const { items, total } = await accommodationModel.findAll(where, options(page));
                const incomplete = await evaluateListingsPublishCompleteness({
                    vertical: VerticalEnum.ACCOMMODATION,
                    listings: items
                });
                return { total, incomplete };
            }
        }),
        readIncompleteLinks({
            getHub: (id) => `/mi-cuenta/comercio/venue/${id}/editar`,
            readPage: async (page) => {
                const { items, total } = await venueModel.findAll(where, options(page));
                const incomplete = await evaluateListingsPublishCompleteness({
                    vertical: VerticalEnum.VENUE,
                    listings: items
                });
                return { total, incomplete };
            }
        }),
        readIncompleteLinks({
            getHub: (id) => `/mi-cuenta/comercio/experience/${id}/editar`,
            readPage: async (page) => {
                const { items, total } = await experienceModel.findAll(where, options(page));
                const incomplete = await evaluateListingsPublishCompleteness({
                    vertical: VerticalEnum.EXPERIENCE,
                    listings: items
                });
                return { total, incomplete };
            }
        })
    ]);
    return groups.flat();
}
