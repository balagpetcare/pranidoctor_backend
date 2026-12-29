/**
 * Every semen provider with what it actually holds: the admin's provider register and the one-provider page.
 *
 * Read-only and cross-company, so it is reached only from ADMIN-gated routes. The stock figures come from the same
 * `stockIndex` / `batchRows` helpers the bull register uses, scoped to "every company on this provider"; a provider
 * total here is the sum of the batches listed under it, and cannot disagree with the bull screens.
 *
 * Batches carry their own provider. A bull that was moved keeps its earlier batches with the provider that produced
 * them, so those straws count there and not under the bull's present provider.
 */
import { getPrisma } from '../../shared/database/prisma.js';

import type { SvcOk } from './organization.service.js';
import { batchRows, stateOf, stockIndex, type BullControlBatch, type BullControlState } from './semen-bull-control.service.js';
import { semenNotFound, type SemenFail } from './semen-scope.js';

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;
/** Providers read at once. Each costs a handful of queries, and the pool is shared with live traffic. */
const PARALLEL = 4;
const MAX_ROWS = 500;

export type ProviderOverviewRow = {
  id: string;
  slug: string;
  name: string;
  nameBn: string | null;
  logoFileId: string | null;
  isActive: boolean;
  verificationStatus: string;
  bulls: { total: number; approved: number };
  batches: { total: number; approved: number; pending: number };
  templates: { total: number; live: number };
  /** Straws in the companies' own stock. */
  central: number;
  /** Straws technicians hold and have not reserved. */
  inField: number;
  /** Straws, central and field, in batches already expired or expiring within 30 days. */
  expiring: number;
  /** Straws and services recorded against this provider in the last 30 days, batch known or not. */
  used30d: number;
  services30d: number;
  state: BullControlState;
  activeTechnicians: number;
  openAlerts: number;
  organization: { id: string; nameEn: string; nameBn: string; status: string } | null;
};

type ProviderFigures = { row: ProviderOverviewRow; batches: Array<BullControlBatch & { bullId: string | null }> };

const providerSelect = {
  id: true,
  slug: true,
  name: true,
  nameBn: true,
  logoUploadedFileId: true,
  isActive: true,
  verificationStatus: true,
  organization: { select: { id: true, nameEn: true, nameBn: true, status: true } },
} as const;

type ProviderRecord = {
  id: string;
  slug: string;
  name: string;
  nameBn: string | null;
  logoUploadedFileId: string | null;
  isActive: boolean;
  verificationStatus: string;
  organization: { id: string; nameEn: string; nameBn: string; status: string } | null;
};

const sum = <T>(rows: T[], pick: (row: T) => number): number => rows.reduce((total, row) => total + pick(row), 0);

const expiresSoon = (expiresOn: string | null): boolean =>
  expiresOn !== null && new Date(expiresOn).getTime() - Date.now() <= WINDOW_DAYS * DAY_MS;

export const batchExpiring = (batch: BullControlBatch): number =>
  batch.expiringIn30 + (expiresSoon(batch.expiresOn) ? batch.central : 0);

async function figuresFor(provider: ProviderRecord): Promise<ProviderFigures> {
  const prisma = getPrisma();
  const semenProviderId = provider.id;
  const [batches, bulls, templates, usage, activeTechnicians, openAlerts] = await Promise.all([
    prisma.semenBatch.findMany({
      where: { semenProviderId },
      orderBy: { batchNo: 'asc' },
      select: { id: true, batchNo: true, status: true, expiresOn: true, bullId: true },
    }),
    prisma.semenBull.groupBy({ by: ['status'], where: { semenProviderId }, _count: { _all: true } }),
    prisma.semenServiceTemplate.groupBy({
      by: ['approvalStatus', 'isActive'],
      where: { semenProviderId },
      _count: { _all: true },
    }),
    prisma.aiServiceRecord.aggregate({
      where: { semenProviderId, serviceDate: { gte: new Date(Date.now() - WINDOW_DAYS * DAY_MS) } },
      _sum: { strawCount: true },
      _count: { _all: true },
    }),
    prisma.companyTechnicianLink.count({ where: { organization: { semenProviderId }, status: 'ACTIVE' } }),
    prisma.semenStockAlert.count({ where: { organization: { semenProviderId }, state: 'OPEN' } }),
  ]);
  const index = await stockIndex({ organizationId: null, semenProviderId }, batches.map((batch) => batch.id));
  const bullOf = new Map(batches.map((batch) => [batch.id, batch.bullId]));
  const rows = batchRows(batches, index).map((row) => ({ ...row, bullId: bullOf.get(row.batchId) ?? null }));

  const central = sum(rows, (row) => row.central);
  const inField = sum(rows, (row) => row.inField);
  const expiring = sum(rows, batchExpiring);
  return {
    batches: rows,
    row: {
      id: provider.id,
      slug: provider.slug,
      name: provider.name,
      nameBn: provider.nameBn,
      logoFileId: provider.logoUploadedFileId,
      isActive: provider.isActive,
      verificationStatus: provider.verificationStatus,
      bulls: {
        total: sum(bulls, (group) => group._count._all),
        approved: sum(bulls.filter((group) => group.status === 'APPROVED'), (group) => group._count._all),
      },
      batches: {
        total: batches.length,
        approved: batches.filter((batch) => batch.status === 'APPROVED').length,
        pending: batches.filter((batch) => batch.status === 'PENDING_VERIFICATION').length,
      },
      templates: {
        total: sum(templates, (group) => group._count._all),
        live: sum(
          templates.filter((group) => group.isActive && group.approvalStatus === 'APPROVED'),
          (group) => group._count._all,
        ),
      },
      central,
      inField,
      expiring,
      used30d: usage._sum.strawCount ?? 0,
      services30d: usage._count._all,
      state: stateOf(central, inField, expiring),
      activeTechnicians,
      openAlerts,
      organization: provider.organization,
    },
  };
}

export async function providerOverview(): Promise<{ providers: ProviderOverviewRow[] }> {
  const records: ProviderRecord[] = await getPrisma().semenProvider.findMany({
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: providerSelect,
  });
  const providers: ProviderOverviewRow[] = [];
  for (let i = 0; i < records.length; i += PARALLEL) {
    const part = await Promise.all(records.slice(i, i + PARALLEL).map(figuresFor));
    providers.push(...part.map((figures) => figures.row));
  }
  return { providers };
}

export type ProviderDetail = {
  provider: ProviderOverviewRow & { description: string | null; descriptionBn: string | null };
  bulls: Array<{
    bullId: string;
    code: string;
    name: string | null;
    nameBn: string | null;
    status: string;
    breedEn: string | null;
    breedBn: string | null;
    batchCount: number;
    central: number;
    inField: number;
    expiring: number;
    used30d: number;
    state: BullControlState;
  }>;
  batches: Array<{
    batchId: string;
    batchNo: string;
    status: string;
    bullCode: string | null;
    producedOn: string | null;
    expiresOn: string | null;
    central: number;
    inField: number;
    expiring: number;
    used30d: number;
  }>;
  technicians: Array<{
    linkId: string;
    name: string | null;
    internalCode: string | null;
    status: string;
    onHand: number;
  }>;
  templates: Array<{
    templateId: string;
    internalName: string;
    approvalStatus: string;
    isActive: boolean;
    basePrice: number;
    bullCode: string | null;
  }>;
  movements: Array<{
    id: string;
    type: string;
    batchNo: string;
    quantityDelta: number;
    balanceAfter: number;
    reason: string;
    createdAt: string;
  }>;
};

export async function providerDetail(providerId: string): Promise<SvcOk<ProviderDetail> | SemenFail> {
  const prisma = getPrisma();
  const record = await prisma.semenProvider.findUnique({
    where: { id: providerId },
    select: { ...providerSelect, description: true, descriptionBn: true },
  });
  if (!record) return semenNotFound('প্রদানকারী');

  const [figures, bulls, batchMeta, links, templates, movements] = await Promise.all([
    figuresFor(record),
    prisma.semenBull.findMany({
      where: { semenProviderId: providerId },
      orderBy: { code: 'asc' },
      take: MAX_ROWS,
      select: { id: true, code: true, name: true, nameBn: true, status: true, breedId: true },
    }),
    prisma.semenBatch.findMany({
      where: { semenProviderId: providerId },
      select: { id: true, producedOn: true, bull: { select: { code: true } } },
    }),
    prisma.companyTechnicianLink.findMany({
      where: { organization: { semenProviderId: providerId } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: MAX_ROWS,
      select: { id: true, status: true, internalCode: true, technician: { select: { displayName: true } } },
    }),
    prisma.semenServiceTemplate.findMany({
      where: { semenProviderId: providerId },
      orderBy: { internalName: 'asc' },
      take: MAX_ROWS,
      select: {
        id: true,
        internalName: true,
        approvalStatus: true,
        isActive: true,
        defaultBasePrice: true,
        bull: { select: { code: true } },
      },
    }),
    prisma.companyStockMovement.findMany({
      where: { batch: { semenProviderId: providerId } },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true,
        type: true,
        quantityDelta: true,
        balanceAfter: true,
        reason: true,
        createdAt: true,
        batch: { select: { batchNo: true } },
      },
    }),
  ]);

  const breedIds = [...new Set(bulls.map((bull) => bull.breedId).filter((id): id is string => id !== null))];
  const breeds = new Map(
    (breedIds.length === 0
      ? []
      : await prisma.livestockBreed.findMany({
          where: { id: { in: breedIds } },
          select: { id: true, nameEn: true, nameBn: true },
        })
    ).map((breed) => [breed.id, breed]),
  );
  const meta = new Map(batchMeta.map((batch) => [batch.id, batch]));
  const onHand = new Map<string, number>();
  for (const holder of figures.batches.flatMap((batch) => batch.holders)) {
    onHand.set(holder.linkId, (onHand.get(holder.linkId) ?? 0) + holder.onHand);
  }

  return {
    ok: true,
    value: {
      provider: { ...figures.row, description: record.description, descriptionBn: record.descriptionBn },
      bulls: bulls.map((bull) => {
        const own = figures.batches.filter((batch) => batch.bullId === bull.id);
        const breed = bull.breedId ? breeds.get(bull.breedId) : undefined;
        const central = sum(own, (batch) => batch.central);
        const inField = sum(own, (batch) => batch.inField);
        const expiring = sum(own, batchExpiring);
        return {
          bullId: bull.id,
          code: bull.code,
          name: bull.name,
          nameBn: bull.nameBn,
          status: bull.status,
          breedEn: breed?.nameEn ?? null,
          breedBn: breed?.nameBn ?? null,
          batchCount: own.length,
          central,
          inField,
          expiring,
          used30d: sum(own, (batch) => batch.used30d),
          state: stateOf(central, inField, expiring),
        };
      }),
      batches: figures.batches.map((batch) => ({
        batchId: batch.batchId,
        batchNo: batch.batchNo,
        status: batch.status,
        bullCode: meta.get(batch.batchId)?.bull?.code ?? null,
        producedOn: meta.get(batch.batchId)?.producedOn?.toISOString() ?? null,
        expiresOn: batch.expiresOn,
        central: batch.central,
        inField: batch.inField,
        expiring: batchExpiring(batch),
        used30d: batch.used30d,
      })),
      technicians: links.map((link) => ({
        linkId: link.id,
        name: link.technician.displayName,
        internalCode: link.internalCode,
        status: link.status,
        onHand: onHand.get(link.id) ?? 0,
      })),
      templates: templates.map((template) => ({
        templateId: template.id,
        internalName: template.internalName,
        approvalStatus: template.approvalStatus,
        isActive: template.isActive,
        basePrice: Number(template.defaultBasePrice),
        bullCode: template.bull?.code ?? null,
      })),
      movements: movements.map((movement) => ({
        id: movement.id,
        type: movement.type,
        batchNo: movement.batch.batchNo,
        quantityDelta: movement.quantityDelta,
        balanceAfter: movement.balanceAfter,
        reason: movement.reason,
        createdAt: movement.createdAt.toISOString(),
      })),
    },
  };
}
