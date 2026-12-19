import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { decideAddonEligibility } from '../../src/addon-eligibility/decide-addon-eligibility';

const vertical = 'venue';

const decide = (args: {
    readonly entitlementKeys?: readonly string[];
    readonly limitKeys?: readonly string[];
    readonly planOnly?: ReadonlyMap<string, number>;
    readonly ownerBusinessLines?: readonly string[];
}) =>
    decideAddonEligibility({
        vertical,
        entitlementKeys: args.entitlementKeys ?? [],
        limitKeys: args.limitKeys ?? [],
        planOnly: args.planOnly ?? new Map(),
        ownerBusinessLines: args.ownerBusinessLines ?? []
    });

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
});
