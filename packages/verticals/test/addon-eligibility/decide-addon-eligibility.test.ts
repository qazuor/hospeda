import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { decideAddonEligibility } from '../../src/addon-eligibility/decide-addon-eligibility';

const vertical = 'venue';

const decide = (args: {
    readonly vertical?: string;
    readonly entitlementKeys?: readonly string[];
    readonly limitKeys?: readonly string[];
    readonly planOnly?: ReadonlyMap<string, number>;
    readonly effective?: ReadonlyMap<string, number>;
    readonly ownerBusinessLines?: readonly string[];
}) => {
    const planOnly = args.planOnly ?? new Map();
    return decideAddonEligibility({
        vertical: args.vertical ?? vertical,
        entitlementKeys: args.entitlementKeys ?? [],
        limitKeys: args.limitKeys ?? [],
        planOnly,
        effective: args.effective ?? planOnly,
        ownerBusinessLines: args.ownerBusinessLines ?? []
    });
};

describe('decideAddonEligibility (HOS-2292)', () => {
    it('an add-on that grants no keys is eligible (visibility boost)', () => {
        expect(decide({})).toEqual({ eligible: true });
    });

    it('a limit pack with a plan base of 0 answers NO_BASE_CAPACITY', () => {
        expect(decide({ limitKeys: ['max_venue_active_events'], planOnly: new Map() })).toEqual({
            eligible: false,
            reason: 'NO_BASE_CAPACITY'
        });
    });

    it('a limit pack with an unlimited plan answers ALREADY_GRANTED', () => {
        expect(
            decide({
                limitKeys: ['max_venue_active_events'],
                planOnly: new Map([
                    ['manage_venue_events', 1],
                    ['max_venue_active_events', UNLIMITED_LIMIT_VALUE]
                ])
            })
        ).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('a limit pack with a finite base answers eligible (Basico-like base 1)', () => {
        expect(
            decide({
                limitKeys: ['max_venue_active_events'],
                planOnly: new Map([
                    ['manage_venue_events', 1],
                    ['max_venue_active_events', 1]
                ])
            })
        ).toEqual({ eligible: true });
    });

    it('a limit whose capability entitlement is missing answers NO_BASE_CAPACITY', () => {
        expect(
            decide({
                limitKeys: ['max_venue_active_events'],
                planOnly: new Map([['max_venue_active_events', 1]])
            })
        ).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
    });

    it('an entitlement key already in the plan answers ALREADY_GRANTED', () => {
        expect(
            decide({
                entitlementKeys: ['view_advanced_stats'],
                planOnly: new Map([['view_advanced_stats', 1]])
            })
        ).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('a plain entitlement key the plan does not grant answers eligible (Basico/Pro)', () => {
        expect(decide({ entitlementKeys: ['view_advanced_stats'], planOnly: new Map() })).toEqual({
            eligible: true
        });
    });

    it.each([
        'accommodation',
        'venue',
        'experience'
    ])('solo-vip (vip_only_promotions) is offered to Basico/Pro and not to Premium in %s (HOS-2706)', (vertical) => {
        // Arrange: Premium carries the key in its plan, Basico/Pro do not.
        const premium = new Map([['vip_only_promotions', 1]]);

        // Act / Assert
        expect(
            decide({ vertical, entitlementKeys: ['vip_only_promotions'], planOnly: new Map() })
        ).toEqual({ eligible: true });
        expect(
            decide({ vertical, entitlementKeys: ['vip_only_promotions'], planOnly: premium })
        ).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('a trait key whose section capability is missing answers NO_BASE_CAPACITY', () => {
        expect(
            decide({
                entitlementKeys: ['multilingual_venue_menu'],
                planOnly: new Map(),
                ownerBusinessLines: ['food']
            })
        ).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
    });

    it('a trait key whose section is owned by a line the owner lacks answers RUBRO_MISMATCH', () => {
        expect(
            decide({
                entitlementKeys: ['multilingual_venue_menu'],
                planOnly: new Map([['manage_venue_menu', 1]]),
                ownerBusinessLines: ['nightlife']
            })
        ).toEqual({ eligible: false, reason: 'RUBRO_MISMATCH' });
    });

    it('a trait key with the section line present and not granted answers eligible', () => {
        expect(
            decide({
                entitlementKeys: ['multilingual_venue_menu'],
                planOnly: new Map([['manage_venue_menu', 1]]),
                ownerBusinessLines: ['food']
            })
        ).toEqual({ eligible: true });
    });

    it('a trait key whose own value is granted answers ALREADY_GRANTED (premium)', () => {
        expect(
            decide({
                entitlementKeys: ['multilingual_venue_menu'],
                planOnly: new Map([
                    ['manage_venue_menu', 1],
                    ['multilingual_venue_menu', 1]
                ]),
                ownerBusinessLines: ['food']
            })
        ).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('RUBRO_MISMATCH wins over NO_BASE_CAPACITY, and both win over ALREADY_GRANTED', () => {
        expect(
            decide({
                entitlementKeys: ['multilingual_venue_menu'],
                planOnly: new Map([['multilingual_venue_menu', 1]]),
                ownerBusinessLines: ['nightlife']
            })
        ).toEqual({ eligible: false, reason: 'RUBRO_MISMATCH' });
    });

    describe('the guest-list pack (HOS-2286)', () => {
        const pro = new Map([
            ['venue_guest_list', 1],
            ['max_venue_guest_list_size', 100]
        ]);
        const guestListPack = (args: {
            readonly planOnly: ReadonlyMap<string, number>;
            readonly ownerBusinessLines: readonly string[];
        }) => decide({ limitKeys: ['max_venue_guest_list_size'], ...args });

        it('a Pro owner with a nightlife listing is eligible', () => {
            expect(guestListPack({ planOnly: pro, ownerBusinessLines: ['nightlife'] })).toEqual({
                eligible: true
            });
        });

        it('a Pro owner with only food listings answers RUBRO_MISMATCH', () => {
            expect(guestListPack({ planOnly: pro, ownerBusinessLines: ['food'] })).toEqual({
                eligible: false,
                reason: 'RUBRO_MISMATCH'
            });
        });

        it('a Basico owner (no list) answers NO_BASE_CAPACITY', () => {
            expect(
                guestListPack({ planOnly: new Map(), ownerBusinessLines: ['nightlife'] })
            ).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
        });

        it('a Premium owner (no cap) answers ALREADY_GRANTED', () => {
            expect(
                guestListPack({
                    planOnly: new Map([
                        ['venue_guest_list', 1],
                        ['max_venue_guest_list_size', UNLIMITED_LIMIT_VALUE]
                    ]),
                    ownerBusinessLines: ['nightlife']
                })
            ).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
        });
    });

    it('a venue promotion pack with finite base 2 and create_promotions is eligible', () => {
        // Arrange
        const planOnly = new Map([
            ['create_promotions', 1],
            ['max_active_promotions', 2]
        ]);

        // Act
        const result = decide({ limitKeys: ['max_active_promotions'], planOnly });

        // Assert
        expect(result).toEqual({ eligible: true });
    });

    it('a venue promotion pack with an unlimited plan is ALREADY_GRANTED', () => {
        // Arrange
        const planOnly = new Map([
            ['create_promotions', 1],
            ['max_active_promotions', UNLIMITED_LIMIT_VALUE]
        ]);

        // Act
        const result = decide({ limitKeys: ['max_active_promotions'], planOnly });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('a venue promotion pack without create_promotions has NO_BASE_CAPACITY', () => {
        // Arrange
        const planOnly = new Map([['max_active_promotions', 2]]);

        // Act
        const result = decide({ limitKeys: ['max_active_promotions'], planOnly });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
    });

    it('an experience certificate is eligible when the plan does not grant it', () => {
        // Act
        const result = decide({
            vertical: 'experience',
            entitlementKeys: ['issue_experience_certificate']
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });

    it('an experience certificate already granted by the plan is ALREADY_GRANTED', () => {
        // Arrange
        const planOnly = new Map([['issue_experience_certificate', 1]]);

        // Act
        const result = decide({
            vertical: 'experience',
            entitlementKeys: ['issue_experience_certificate'],
            planOnly
        });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('an extra departures pack with a finite base and its capability is eligible', () => {
        // Arrange
        const planOnly = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', 5]
        ]);

        // Act
        const result = decide({
            vertical: 'experience',
            limitKeys: ['max_experience_departures'],
            planOnly
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });

    it('an extra departures pack with an unlimited plan is ALREADY_GRANTED', () => {
        // Arrange
        const planOnly = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', UNLIMITED_LIMIT_VALUE]
        ]);

        // Act
        const result = decide({
            vertical: 'experience',
            limitKeys: ['max_experience_departures'],
            planOnly
        });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('an extra departures pack with a positive limit but no capability has NO_BASE_CAPACITY', () => {
        // Arrange
        const planOnly = new Map([['max_experience_departures', 5]]);

        // Act
        const result = decide({
            vertical: 'experience',
            limitKeys: ['max_experience_departures'],
            planOnly
        });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
    });

    it('a base-feature bundle is eligible when the plan grants neither key', () => {
        // Act
        const result = decide({
            vertical: 'experience',
            entitlementKeys: ['manage_experience_departures'],
            limitKeys: ['max_experience_departures']
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });

    it('a base-feature bundle is ALREADY_GRANTED when the plan has its capability and finite limit', () => {
        // Arrange
        const planOnly = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', 5]
        ]);

        // Act
        const result = decide({
            vertical: 'experience',
            entitlementKeys: ['manage_experience_departures'],
            limitKeys: ['max_experience_departures'],
            planOnly
        });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('a base-feature bundle is ALREADY_GRANTED when the plan has its capability and unlimited limit', () => {
        // Arrange
        const planOnly = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', UNLIMITED_LIMIT_VALUE]
        ]);

        // Act
        const result = decide({
            vertical: 'experience',
            entitlementKeys: ['manage_experience_departures'],
            limitKeys: ['max_experience_departures'],
            planOnly
        });

        // Assert
        expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
    });

    it('an extra departures pack uses addon-only capacity from the full effective set', () => {
        // Arrange
        const planOnly = new Map<string, number>();
        const effective = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', 5]
        ]);

        // Act
        const result = decide({
            vertical: 'experience',
            limitKeys: ['max_experience_departures'],
            planOnly,
            effective
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });

    it('an extra departures pack keeps its unlimited check on the plan-only set', () => {
        // Arrange
        const planOnly = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', 5]
        ]);
        const effective = new Map([
            ['manage_experience_departures', 1],
            ['max_experience_departures', UNLIMITED_LIMIT_VALUE]
        ]);

        // Act
        const result = decide({
            vertical: 'experience',
            limitKeys: ['max_experience_departures'],
            planOnly,
            effective
        });

        // Assert
        expect(result).toEqual({ eligible: true });
    });
    describe('featured_event (HOS-2288)', () => {
        const featuredEvent = ['featured_event'];

        it('is eligible for a plan with the events capability and no featured listing (Pro)', () => {
            // Arrange
            const planOnly = new Map([['manage_venue_events', 1]]);

            // Act
            const result = decide({ entitlementKeys: featuredEvent, planOnly });

            // Assert
            expect(result).toEqual({ eligible: true });
        });

        it('answers NO_BASE_CAPACITY when the plan has no events capability (Basico)', () => {
            // Arrange
            const planOnly = new Map<string, number>();

            // Act
            const result = decide({ entitlementKeys: featuredEvent, planOnly });

            // Assert
            expect(result).toEqual({ eligible: false, reason: 'NO_BASE_CAPACITY' });
        });

        it('answers ALREADY_GRANTED when the plan already features the venue (Premium)', () => {
            // Arrange
            const planOnly = new Map([
                ['manage_venue_events', 1],
                ['featured_listing', 1]
            ]);

            // Act
            const result = decide({ entitlementKeys: featuredEvent, planOnly });

            // Assert
            expect(result).toEqual({ eligible: false, reason: 'ALREADY_GRANTED' });
        });
    });
});
