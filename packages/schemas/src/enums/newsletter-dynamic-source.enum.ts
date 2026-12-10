/** Content sources declared for newsletter dynamic blocks. */
export enum NewsletterDynamicSourceEnum {
    MOST_VIEWED = 'most_viewed',
    NEWEST = 'newest',
    TOP_RATED = 'top_rated',
    /** Reserved until featured listings are enabled for newsletters. */
    FEATURED = 'featured',
    PUBLISHED_SINCE_LAST_EDITION = 'published_since_last_edition'
}
