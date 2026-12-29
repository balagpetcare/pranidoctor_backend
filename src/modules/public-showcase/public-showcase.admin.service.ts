/**
 * Publishing to the public website. The rule: an item may only be published when the
 * public projection would actually render it. Both sides read `public-showcase.rules.ts`,
 * and every publish re-reads the blocker arrays inside the transaction that writes,
 * rolling the whole batch back if anything would still not render.
 */
import { getPrisma } from '../../shared/database/prisma.js';
import { recordAdminAudit } from '../portal/portal-audit.js';

import {
  listCandidates,
  resolveGuideCredits,
  summarizeAll,
  toBlockerViews,
  writePublication,
  type BlockerView,
  type CandidateFilters,
  type ShowcaseCandidateRow,
  type TypeSummary,
} from './public-showcase.admin.repository.js';
import type { ShowcaseLocale, ShowcaseType } from './public-showcase.rules.js';

export interface ServiceFailure {
  ok: false;
  code: string;
  message: string;
  status: number;
  details?: unknown;
}

export type ServiceResult<T> = { ok: true; data: T } | ServiceFailure;

export interface PublishInput {
  type: ShowcaseType;
  ids: string[];
  action: 'publish' | 'unpublish';
  locale: ShowcaseLocale;
  actor: { id: string; role: string; displayName: string | null };
  authorDisplayName?: string | undefined;
  reviewerDisplayName?: string | undefined;
  request?: Request | undefined;
}

export interface PublishOutcome {
  type: ShowcaseType;
  action: 'publish' | 'unpublish';
  ids: string[];
  items: Array<{ id: string; title: string; live: boolean; blockers: BlockerView[] }>;
}

interface BlockedItem {
  id: string;
  title: string;
  blockers: BlockerView[];
}

function fail(code: string, message: string, status: number, details?: unknown): ServiceFailure {
  return { ok: false, code, message, status, ...(details === undefined ? {} : { details }) };
}

export async function showcaseSummary(locale: ShowcaseLocale): Promise<{
  locale: ShowcaseLocale;
  types: TypeSummary[];
}> {
  return { locale, types: await summarizeAll(getPrisma(), locale) };
}

export async function showcaseCandidates(
  type: ShowcaseType,
  locale: ShowcaseLocale,
  filters: CandidateFilters,
): Promise<{ items: unknown[]; total: number }> {
  const { items, total } = await listCandidates(getPrisma(), type, locale, filters);
  return {
    items: items.map((row) => ({
      ...row,
      type,
      blockers: toBlockerViews(row.blockers, type, locale),
    })),
    total,
  };
}

/**
 * Guide bylines are public text, so an admin email is never used as one. The credits come
 * from the acting admin and the post author's profile, or from explicit overrides.
 */
async function guideCreditsFor(
  input: PublishInput,
  rows: readonly ShowcaseCandidateRow[],
): Promise<{ credits: Map<string, { authorDisplayName: string; reviewerDisplayName: string }>; blocked: BlockedItem[] }> {
  const credits = new Map<string, { authorDisplayName: string; reviewerDisplayName: string }>();
  const blocked: BlockedItem[] = [];
  const db = getPrisma();
  for (const row of rows) {
    const resolved = await resolveGuideCredits(db, row.id, input.actor.displayName);
    const author = input.authorDisplayName?.trim() || resolved.authorDisplayName;
    const reviewer = input.reviewerDisplayName?.trim() || resolved.reviewerDisplayName;
    const missing: BlockerView[] = [];
    if (!author) {
      missing.push({
        code: 'GUIDE_AUTHOR_NAME_MISSING',
        message: 'The post author has no display name. Add one on their admin profile or supply an author name.',
        group: 'listing',
      });
    }
    if (!reviewer) {
      missing.push({
        code: 'GUIDE_REVIEWER_NAME_MISSING',
        message: 'Your admin account has no display name. Add one in settings or supply a reviewer name.',
        group: 'listing',
      });
    }
    if (missing.length > 0 || !author || !reviewer) {
      blocked.push({ id: row.id, title: row.title, blockers: missing });
      continue;
    }
    credits.set(row.id, { authorDisplayName: author, reviewerDisplayName: reviewer });
  }
  return { credits, blocked };
}

export async function publishShowcaseItems(input: PublishInput): Promise<ServiceResult<PublishOutcome>> {
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) return fail('VALIDATION_FAILED', 'No items selected', 422);
  if (ids.length > 100) return fail('VALIDATION_FAILED', 'Select at most 100 items at a time', 422);

  const db = getPrisma();
  const before = await listCandidates(db, input.type, input.locale, {
    ids,
    page: 1,
    limit: ids.length,
    state: 'all',
  });
  const found = new Set(before.items.map((row) => row.id));
  const unknown = ids.filter((id) => !found.has(id));
  if (unknown.length > 0) {
    return fail('UNKNOWN_ITEM', 'Some selected records no longer exist', 404, { unknown });
  }

  let guideCredits = new Map<string, { authorDisplayName: string; reviewerDisplayName: string }>();
  if (input.action === 'publish') {
    const blocked = before.items
      .filter((row) => row.sourceBlockers.length > 0)
      .map((row) => ({
        id: row.id,
        title: row.title,
        blockers: toBlockerViews(row.sourceBlockers, input.type, input.locale),
      }));
    if (blocked.length > 0) {
      return fail(
        'PUBLISH_BLOCKED',
        'Some selected records cannot be published — the website would not render them',
        409,
        { blocked },
      );
    }
    if (input.type === 'guide') {
      const resolved = await guideCreditsFor(input, before.items);
      if (resolved.blocked.length > 0) {
        return fail('PUBLISH_BLOCKED', 'A guide byline cannot be completed', 409, {
          blocked: resolved.blocked,
        });
      }
      guideCredits = resolved.credits;
    }
  }

  let after: ShowcaseCandidateRow[] = [];
  try {
    await db.$transaction(async (tx) => {
      for (const id of ids) {
        const credits = guideCredits.get(id) ?? { authorDisplayName: '', reviewerDisplayName: '' };
        await writePublication(tx, input.type, id, input.action, { locale: input.locale, ...credits });
      }
      // The write stands only if the public projection agrees with it.
      const reread = await listCandidates(tx, input.type, input.locale, {
        ids,
        page: 1,
        limit: ids.length,
        state: 'all',
      });
      const wrong = reread.items.filter((row) =>
        input.action === 'publish' ? row.blockers.length > 0 : row.live,
      );
      if (wrong.length > 0) {
        throw new PublicationVerificationError(
          wrong.map((row) => ({
            id: row.id,
            title: row.title,
            blockers: toBlockerViews(row.blockers, input.type, input.locale),
          })),
        );
      }
      after = reread.items;
    });
  } catch (error) {
    if (error instanceof PublicationVerificationError) {
      return fail(
        'PUBLICATION_VERIFICATION_FAILED',
        'The write was rolled back because the website would not render the result',
        500,
        { blocked: error.items },
      );
    }
    throw error;
  }

  for (const id of ids) {
    await recordAdminAudit({
      actorUserId: input.actor.id,
      actorRole: input.actor.role,
      action: input.action === 'publish' ? 'SHOWCASE_PUBLISH' : 'SHOWCASE_UNPUBLISH',
      targetType: `PublicShowcase:${input.type}`,
      targetId: id,
      reason: null,
      after: { action: input.action, locale: input.locale },
      ...(input.request ? { request: input.request } : {}),
    });
  }

  return {
    ok: true,
    data: {
      type: input.type,
      action: input.action,
      ids,
      items: after.map((row) => ({
        id: row.id,
        title: row.title,
        live: row.live,
        blockers: toBlockerViews(row.blockers, input.type, input.locale),
      })),
    },
  };
}

class PublicationVerificationError extends Error {
  readonly items: BlockedItem[];
  constructor(items: BlockedItem[]) {
    super('publication verification failed');
    this.name = 'PublicationVerificationError';
    this.items = items;
  }
}
