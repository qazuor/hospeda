/**
 * @file comparison-row-icons.ts
 * @description Semantic icon mapping for the plan comparison table rows (SPEC-299
 * OQ-6). Keyed by the stable `RowConfig.id` used in `PlanComparisonTable.astro`,
 * so a single entry covers a row whether it appears in the tourist groups or the
 * owner `asTourist` group. Extracted from the component to keep that file focused
 * on rendering and within the project's file-size budget.
 *
 * The values are decorative-only icons; the table renders them with `aria-hidden`
 * because the row label text already conveys meaning.
 */

import {
    AskToAiIcon,
    BarChartIcon,
    BedIcon,
    BellIcon,
    BookmarkIcon,
    BriefcaseIcon,
    BuildingsIcon,
    CalendarIcon,
    ChatIcon,
    CheckCircleIcon,
    ClockIcon,
    ColumnIcon,
    CompassIcon,
    ConfettiIcon,
    EditIcon,
    FavoriteIcon,
    FileTextIcon,
    GalleryIcon,
    GlobeIcon,
    HomeIcon,
    type IconProps,
    ImageIcon,
    ImportIcon,
    MegaphoneIcon,
    PaletteIcon,
    QrCodeIcon,
    QuotesIcon,
    RefreshIcon,
    SearchIcon,
    ShieldIcon,
    SparkleIcon,
    StarIcon,
    StatisticsIcon,
    TrendingUpIcon,
    UsersIcon,
    VenueIcon,
    VideoIcon
} from '@repo/icons';
import type { ComponentType } from 'react';

/**
 * Row id → icon component. `undefined` for any unmapped id so the template guard
 * (`{RowIcon && ...}`) renders no icon instead of crashing.
 */
export const COMPARISON_ROW_ICONS: Record<string, ComponentType<IconProps> | undefined> = {
    // Tourist experience
    favorites: FavoriteIcon,
    collections: BookmarkIcon,
    reviews: StarIcon,
    recommendations: CompassIcon,
    compare: ColumnIcon,
    searchHistory: ClockIcon,
    alertsOffers: BellIcon,
    compareItems: ColumnIcon,
    activeAlerts: BellIcon,
    vipPromotions: StarIcon,
    vipSupport: ChatIcon,
    // Tourist AI
    aiSearch: SearchIcon,
    aiChat: ChatIcon,
    // Complexes and hotels (HOS-55). `complexUnits` and `hotelComplexUnits` are the same cap,
    // never co-rendered.
    hotelRooms: BedIcon,
    complexUnits: BuildingsIcon,
    hotelComplexUnits: BuildingsIcon,
    photosPerUnit: GalleryIcon,
    unitStats: StatisticsIcon,
    // Owner listing
    publish: HomeIcon,
    photos: ImageIcon,
    editInfo: EditIcon,
    respondReviews: QuotesIcon,
    basicStats: BarChartIcon,
    advancedStats: TrendingUpIcon,
    calendar: CalendarIcon,
    calendarSync: RefreshIcon,
    richDescription: FileTextIcon,
    video: VideoIcon,
    ownVideo: VideoIcon,
    promotions: MegaphoneIcon,
    prioritySupport: ShieldIcon,
    featured: SparkleIcon,
    branding: PaletteIcon,
    verificationBadge: CheckCircleIcon,
    // Owner AI
    aiTextImprove: AskToAiIcon,
    aiTranslate: GlobeIcon,
    aiImport: ImportIcon,
    // Same icon as `aiChat` on purpose — distinct audiences, never co-rendered.
    aiChatOwner: ChatIcon,
    aiSupport: BriefcaseIcon,
    // Venue (HOS-1032). `PlanComparisonTable` guards with `{RowIcon && …}`,
    // so an unmapped row degrades silently — which is why the two venue/experience
    // tables would otherwise have rendered ONE iconed row among fifteen, beside
    // owner and tourist tables where every row has one.
    maxVenues: VenueIcon,
    publishVenue: HomeIcon,
    editVenueInfo: EditIcon,
    venueMenu: FileTextIcon,
    venueDailySpecial: CalendarIcon,
    venueEvents: MegaphoneIcon,
    venueEventRecurrence: RefreshIcon,
    // HOS-2262: the venue event tools and the VIP-only promotions row.
    listingPromotions: MegaphoneIcon,
    venueActiveEventsLimit: CalendarIcon,
    venueEventStats: BarChartIcon,
    venueEventNotifications: BellIcon,
    venueEventNotificationsLimit: BellIcon,
    vipOnlyPromotions: SparkleIcon,
    venueGuestList: UsersIcon,
    venueGuestListLimit: UsersIcon,
    venueReservations: CalendarIcon,
    venueGroupReservations: ConfettiIcon,
    venueVideos: VideoIcon,
    menuItemPhotos: ImageIcon,
    multilingualMenu: GlobeIcon,
    menuQrScanMetrics: QrCodeIcon,
    listingRespondReviews: QuotesIcon,
    listingAdvancedStats: TrendingUpIcon,
    listingFeatured: SparkleIcon,
    venuePhotos: ImageIcon,
    aiFaqDraft: AskToAiIcon,
    // Experiences (HOS-1032)
    experiencePhotos: ImageIcon,
    maxExperiences: CompassIcon,
    publishExperience: HomeIcon,
    editExperienceInfo: EditIcon,
    experienceDirections: CompassIcon,
    experienceVideos: VideoIcon,
    experienceCertificate: CheckCircleIcon,
    experienceDepartures: CalendarIcon,
    experienceDepartureLimit: CalendarIcon,
    // Shared by both venue and experience verticals
    listingPdf: FileTextIcon,
    // Same icon as `aiChat` / `aiChatOwner`, same reason: distinct audiences.
    aiChatListing: ChatIcon
};
