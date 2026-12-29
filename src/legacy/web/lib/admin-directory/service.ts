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
