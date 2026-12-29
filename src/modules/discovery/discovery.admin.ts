import type { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';

import { Prisma, ProviderStatus } from '../../generated/prisma/index.js';
import { getPrisma } from '../../shared/database/prisma.js';
import { NotFoundError, ValidationError } from '../../shared/errors/index.js';
import { authAdmin, requireRole } from '../../shared/security/middleware/auth.middleware.js';

import { idSchema } from './discovery.validator.js';
import { rankLateralSql, rankPartsForLateralSql, rankScoreForRkSql, rankSelectSql } from './discovery.ranking.js';

const listQuery = z
  .object({
    status: z.nativeEnum(ProviderStatus).optional(),
    page: z.coerce.number().int().min(1).max(500).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

const statusBody = z.object({ status: z.nativeEnum(ProviderStatus) }).strict();
const idParams = z.object({ id: idSchema }).strict();

function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.infer<S> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new ValidationError('VALIDATION_FAILED', 'Invalid request', {
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

/**
 * Admin control over animal health workers (doctors and AI technicians already have
 * their own admin services). Hold / suspend / reactivate; a non-ACTIVE worker is also
 * forced offline so they disappear from public lists immediately (lists additionally
 * filter on ACTIVE; public caches expire within ~60s).
 */
export function configureDiscoveryAdminRoutes(router: Router): void {
  const guard = [authAdmin, requireRole('ADMIN', 'SUPER_ADMIN')] as const;

  router.get('/admin/health-workers', ...guard, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = parse(listQuery, req.query);
      const prisma = getPrisma();
      const where = q.status ? { providerStatus: q.status } : {};
      const [items, total] = await Promise.all([
        prisma.healthWorkerProfile.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (q.page - 1) * q.limit,
          take: q.limit,
          select: {
            id: true,
            displayName: true,
            providerStatus: true,
            verifiedAt: true,
            ratingAvg: true,
            ratingCount: true,
            serviceFeeBdt: true,
            createdAt: true,
          },
        }),
        prisma.healthWorkerProfile.count({ where }),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, data: items, meta: { page: q.page, limit: q.limit, total } });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    '/admin/health-workers/:id/status',
    ...guard,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = parse(idParams, req.params);
        const { status } = parse(statusBody, req.body);
        const prisma = getPrisma();
        const existing = await prisma.healthWorkerProfile.findUnique({ where: { id }, select: { id: true } });
        if (!existing) throw new NotFoundError('HEALTH_WORKER_NOT_FOUND', 'Health worker not found');

        await prisma.$transaction([
          prisma.healthWorkerProfile.update({
            where: { id },
            data: {
              providerStatus: status,
              ...(status === ProviderStatus.ACTIVE ? { verifiedAt: new Date() } : {}),
            },
          }),
          ...(status === ProviderStatus.ACTIVE
            ? []
            : [
                prisma.providerPresence.updateMany({
                  where: { kind: 'HEALTH_WORKER', providerId: id },
                  data: { isOnline: false },
                }),
              ]),
        ]);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ success: true, data: { id, status } });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/admin/service-offerings/:id/hidden',
    ...guard,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = parse(idParams, req.params);
        const { hidden } = parse(z.object({ hidden: z.boolean() }).strict(), req.body);
        const result = await getPrisma().providerServiceOffering.updateMany({
          where: { id },
          data: { adminHidden: hidden },
        });
        if (result.count === 0) throw new NotFoundError('OFFERING_NOT_FOUND', 'Service not found');
        res.setHeader('Cache-Control', 'no-store');
        res.json({ success: true, data: { id, hidden } });
      } catch (error) {
        next(error);
      }
    },
  );

  // Debug view of the ranking engine (design 3.4): score components per doctor,
  // so admins can see why a doctor ranks where they do.
  router.get(
    '/admin/ranking/doctors',
    ...guard,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const q = parse(listQuery, req.query);
        const prisma = getPrisma();
        const base = Prisma.sql`
          SELECT d.id AS id, d."displayName" AS name, d."ratingAvg"::float8 AS rating_avg,
            d."ratingCount"::int AS rating_count,
            (d."verifiedAt" IS NOT NULL) AS verified,
            d."profilePhotoUrl" AS photo, NULLIF(d.degree, '') AS subtitle,
            d."experienceYears" AS exp, d."licenseNumber" AS reg_no,
            d."createdAt" AS created_at,
            (d."providerStatus" = 'ACTIVE') AS active,
            COALESCE((
              SELECT p."adminOnlineAllowed" AND p."isOnline"
                AND p."lastSeenAt" > now() - interval '90 seconds'
              FROM "ProviderPresence" p
              WHERE p.kind = 'DOCTOR' AND p."providerId" = d.id
            ), false) AS is_online
          FROM "DoctorProfile" d
          WHERE d."providerStatus" = 'ACTIVE'
        `;
        const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>(Prisma.sql`
          SELECT u.*, ${rankSelectSql()}, ${rankScoreForRkSql()} AS ranking_score,
            ${rankPartsForLateralSql()} AS ranking_parts
          FROM (${base}) u
          ${rankLateralSql('u', undefined)}
          ORDER BY u.is_online DESC, ranking_score DESC NULLS LAST, u.rating_avg DESC
          LIMIT ${q.limit} OFFSET ${(q.page - 1) * q.limit}
        `);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ success: true, data: rows });
      } catch (error) {
        next(error);
      }
    },
  );
}
