import { z } from "zod";

import {
  AuthAuditAction,
  Prisma,
  UserRole,
  UserStatus,
} from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

const page = {
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
};

export const listUsersQuerySchema = z.object({
  ...page,
  role: z.nativeEnum(UserRole).optional(),
  status: z.nativeEnum(UserStatus).optional(),
});
export const listCustomersQuerySchema = z.object({ ...page });
export const listAnimalsQuerySchema = z.object({
  ...page,
  species: z.string().trim().max(60).optional(),
  active: z.enum(["true", "false"]).optional(),
});
export const listAuthAuditQuerySchema = z.object({
  ...page,
  action: z.nativeEnum(AuthAuditAction).optional(),
  channel: z.string().trim().max(40).optional(),
});

/** Never selects passwordHash / tokens. */
const userSafeSelect = {
  id: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

export async function listUsers(q: z.infer<typeof listUsersQuerySchema>) {
  const where: Prisma.UserWhereInput = {
    ...(q.role ? { role: q.role } : {}),
    ...(q.status ? { status: q.status } : {}),
    ...(q.q
      ? {
          OR: [
            { email: { contains: q.q, mode: "insensitive" } },
            { phone: { contains: q.q } },
          ],
        }
      : {}),
  };
  const [users, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userSafeSelect,
      orderBy: { createdAt: "desc" },
      take: q.limit,
      skip: q.offset,
    }),
    prisma.user.count({ where }),
  ]);
  return { users, meta: { total, limit: q.limit, offset: q.offset } };
}

export async function listCustomers(q: z.infer<typeof listCustomersQuerySchema>) {
  const where: Prisma.CustomerProfileWhereInput = q.q
    ? {
        OR: [
          { displayName: { contains: q.q, mode: "insensitive" } },
          { primaryVillageName: { contains: q.q, mode: "insensitive" } },
          { user: { email: { contains: q.q, mode: "insensitive" } } },
          { user: { phone: { contains: q.q } } },
        ],
      }
    : {};
  const [rows, total] = await Promise.all([
    prisma.customerProfile.findMany({
      where,
      select: {
        id: true,
        displayName: true,
        primaryVillageName: true,
        createdAt: true,
        user: { select: userSafeSelect },
        _count: { select: { ownedAnimals: true, farms: true } },
      },
      orderBy: { createdAt: "desc" },
      take: q.limit,
      skip: q.offset,
    }),
    prisma.customerProfile.count({ where }),
  ]);
  return {
    customers: rows.map(({ _count, ...r }) => ({
      ...r,
      animalCount: _count.ownedAnimals,
      farmCount: _count.farms,
    })),
    meta: { total, limit: q.limit, offset: q.offset },
  };
}

export async function listAnimals(q: z.infer<typeof listAnimalsQuerySchema>) {
  const where: Prisma.AnimalWhereInput = {
    deletedAt: null,
    ...(q.species ? { species: { code: { equals: q.species, mode: "insensitive" } } } : {}),
    ...(q.active ? { status: q.active === "true" ? "ACTIVE" : { not: "ACTIVE" } } : {}),
    ...(q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: "insensitive" } },
            { breedNote: { contains: q.q, mode: "insensitive" } },
            { breed: { labelBn: { contains: q.q, mode: "insensitive" } } },
            { breed: { labelEn: { contains: q.q, mode: "insensitive" } } },
            { tagNumber: { contains: q.q, mode: "insensitive" } },
            { owner: { displayName: { contains: q.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.animal.findMany({
      where,
      select: {
        id: true,
        name: true,
        kind: true,
        sex: true,
        status: true,
        dateOfBirth: true,
        createdAt: true,
        breedNote: true,
        species: { select: { code: true, labelBn: true, labelEn: true } },
        breed: { select: { labelBn: true, labelEn: true } },
        measurements: { where: { weightKg: { not: null } }, orderBy: { measuredAt: "desc" }, take: 1, select: { weightKg: true } },
        owner: { select: { id: true, displayName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: q.limit,
      skip: q.offset,
    }),
    prisma.animal.count({ where }),
  ]);
  return {
    animals: rows.map(({ measurements, owner, status, breed, breedNote, species, ...a }) => ({
      ...a,
      species: species.code,
      speciesLabelBn: species.labelBn,
      speciesLabelEn: species.labelEn,
      breed: breed?.labelBn ?? breedNote ?? null,
      category: a.kind,
      active: status === "ACTIVE",
      weightKg: measurements[0]?.weightKg == null ? null : Number(measurements[0].weightKg),
      customer: owner,
    })),
    meta: { total, limit: q.limit, offset: q.offset },
  };
}

export async function listAuthAudit(q: z.infer<typeof listAuthAuditQuerySchema>) {
  const where: Prisma.AuthAuditEventWhereInput = {
    ...(q.action ? { action: q.action } : {}),
    ...(q.channel ? { channel: q.channel } : {}),
    ...(q.q
      ? {
          OR: [
            { ipAddress: { contains: q.q } },
            { user: { email: { contains: q.q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.authAuditEvent.findMany({
      where,
      select: {
        id: true,
        action: true,
        role: true,
        channel: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        user: { select: { id: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
      take: q.limit,
      skip: q.offset,
    }),
    prisma.authAuditEvent.count({ where }),
  ]);
  return { events: rows, meta: { total, limit: q.limit, offset: q.offset } };
}
