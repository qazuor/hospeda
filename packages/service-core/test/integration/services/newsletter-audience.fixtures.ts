import { NewsletterContentTypeEnum } from '@repo/schemas';

/** Reserve distinct content types for suites sharing one disposable database. */
export const fixtureContentTypes = {
    schedule: NewsletterContentTypeEnum.OFFERS,
    softCap: NewsletterContentTypeEnum.EVENTS,
    dispatch: NewsletterContentTypeEnum.GUIDES
} as const;

/** Explicitly opt out of other audiences, since the DB defaults missing keys to opted in. */
export function fixturePreferences({
    contentType
}: {
    readonly contentType?: NewsletterContentTypeEnum;
} = {}) {
    return {
        offers: contentType === NewsletterContentTypeEnum.OFFERS,
        events: contentType === NewsletterContentTypeEnum.EVENTS,
        guides: contentType === NewsletterContentTypeEnum.GUIDES,
        productNews: contentType === NewsletterContentTypeEnum.PRODUCT_NEWS
    };
}
