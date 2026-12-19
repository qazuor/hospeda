import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../../src/services/newsletter/dynamic/', import.meta.url);
const cases = [
    { file: 'sources/newest.source.ts', predicates: ['eligibleListingPredicate'] },
    {
        file: 'sources/most-viewed.source.ts',
        predicates: ['eligibleListingPredicate', 'eligibleDynamicEntityPredicate']
    },
    { file: 'sources/top-rated.source.ts', predicates: ['eligibleListingPredicate'] },
    { file: 'sources/post.source.ts', predicates: ['eligiblePostPredicate'] },
    { file: 'sources/event.source.ts', predicates: ['eligibleEventPredicate'] },
    { file: 'sources/partner.source.ts', predicates: ['eligiblePartnerPredicate'] },
    { file: 'drizzle-dynamic-source.ts', predicates: ['eligibleListingPredicate'] },
    { file: 'revalidate-dynamic-entity.ts', predicates: ['eligibleDynamicEntityPredicate'] },
    { file: 'persist-campaign-dispatch.ts', predicates: ['eligibleListingPredicate'] },
    { file: 'post-card.loader.ts', predicates: ['publicPostPredicate'] },
    { file: 'event-card.loader.ts', predicates: ['publicEventPredicate'] },
    { file: 'partner-card.loader.ts', predicates: ['publicPartnerPredicate'] }
] as const;

describe('shared dynamic source predicates', () => {
    it.each(cases)('$file calls every canonical predicate', ({ file, predicates }) => {
        const content = readFileSync(new URL(file, root), 'utf8');
        const tree = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
        const calls = new Map<string, number>();
        const inlineEligibility: string[] = [];
        function visit(node: ts.Node) {
            if (ts.isCallExpression(node)) {
                const name = node.expression.getText(tree);
                calls.set(name, (calls.get(name) ?? 0) + 1);
                if (
                    ['eq', 'isNull', 'gte'].includes(name) &&
                    node.arguments[0] &&
                    /^(table|accommodations|venues|experiences|posts|events|partners)\.(publicationStatus|deletedAt|destinationId|relatedDestinationId|reviewsCount|featuredByEntitlement|lifecycleState|visibility|moderationState|presenceModerated|revokedAt)$/.test(
                        node.arguments[0].getText(tree)
                    )
                ) {
                    inlineEligibility.push(node.getText(tree));
                }
            }
            ts.forEachChild(node, visit);
        }
        visit(tree);
        for (const predicate of predicates) {
            expect(calls.get(predicate), `${file} must call ${predicate}`).toBeGreaterThan(0);
        }
        expect(inlineEligibility).toEqual([]);
    });

    it('pins the EVENT boundary and the public POST/PARTNER floors', () => {
        const content = readFileSync(new URL('eligible-dynamic-entity.predicate.ts', root), 'utf8');
        expect(content).toContain('buildEventDateConditions({ startDateAfter: input.now })');
        expect(content).not.toContain('buildEventDateConditions({ startDateAfter: new Date(');
        expect(content).toContain('eq(posts.moderationState, ModerationStatusEnum.APPROVED)');
        expect(content).toContain('eq(posts.lifecycleState, LifecycleStatusEnum.ACTIVE)');
        expect(content).toContain('eq(posts.visibility, VisibilityEnum.PUBLIC)');
        expect(content).toContain('isNotNull(partners.ownerUserId)');
        expect(content).toContain('eq(partners.presenceModerated, false)');
        expect(content).toContain('isNull(partners.revokedAt)');

        const dispatch = readFileSync(new URL('persist-campaign-dispatch.ts', root), 'utf8');
        expect(dispatch).toContain('findDynamicEntityTable(block)');
        expect(dispatch).toContain('dynamicSourcePort?.withTx?.(input.tx)');
        expect(dispatch).toContain('port.revalidate({ block, ids, now: input.resolvedAt })');
    });
});
