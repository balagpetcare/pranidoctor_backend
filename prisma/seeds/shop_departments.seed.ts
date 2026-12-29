/**
 * Seeds the shop departments, their sub-departments and the source-category mapping.
 *
 * Idempotent: safe to run any number of times. Departments and sub-departments are upserted from
 * `prisma/seed-data/shop-departments.json`; a category row is written only for a code that exists in
 * `CatalogProductCategory`, so a stale code in the file is reported instead of creating a dead mapping.
 *
 * Run: npx tsx prisma/seeds/shop_departments.seed.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { prisma } from '../../src/compat/legacy-prisma.js';

type SeedSub = { key: string; nameBn: string; nameEn: string; sortOrder: number };
type SeedDepartment = {
  key: string;
  nameBn: string;
  nameEn: string;
  drawing: string;
  sortOrder: number;
  subs: SeedSub[];
};
type SeedCategory = { code: string; department: string; sub?: string };
/** A product whose department differs from its category: a grooming tool filed under a medicine category. */
type SeedProductRule = { match: string; department: string; sub?: string; reason?: string };
type SeedFile = { departments: SeedDepartment[]; categories: SeedCategory[]; productRules?: SeedProductRule[] };

const here = dirname(fileURLToPath(import.meta.url));

export async function seedShopDepartments(): Promise<{
  departments: number;
  subs: number;
  mapped: number;
  productOverrides: number;
  missingCategories: string[];
}> {
  const file = JSON.parse(
    readFileSync(join(here, '..', 'seed-data', 'shop-departments.json'), 'utf8'),
  ) as SeedFile;

  let subs = 0;
  for (const department of file.departments) {
    await prisma.shopDepartment.upsert({
      where: { key: department.key },
      create: {
        key: department.key,
        nameBn: department.nameBn,
        nameEn: department.nameEn,
        drawing: department.drawing,
        sortOrder: department.sortOrder,
      },
      update: {
        nameBn: department.nameBn,
        nameEn: department.nameEn,
        drawing: department.drawing,
        sortOrder: department.sortOrder,
        isActive: true,
      },
    });
    for (const sub of department.subs) {
      await prisma.shopSubDepartment.upsert({
        where: { key: sub.key },
        create: {
          key: sub.key,
          departmentKey: department.key,
          nameBn: sub.nameBn,
          nameEn: sub.nameEn,
          sortOrder: sub.sortOrder,
        },
        update: {
          departmentKey: department.key,
          nameBn: sub.nameBn,
          nameEn: sub.nameEn,
          sortOrder: sub.sortOrder,
        },
      });
      subs += 1;
    }
  }

  const codes = file.categories.map((c) => c.code);
  const found = await prisma.catalogProductCategory.findMany({
    where: { code: { in: codes } },
    select: { id: true, code: true },
  });
  const byCode = new Map(found.map((row) => [row.code, row.id]));
  const missingCategories = codes.filter((code) => !byCode.has(code));

  let mapped = 0;
  for (const category of file.categories) {
    const categoryId = byCode.get(category.code);
    if (!categoryId) continue;
    await prisma.shopCategoryMap.upsert({
      where: { categoryId },
      create: {
        categoryId,
        categoryCode: category.code,
        departmentKey: category.department,
        subDepartmentKey: category.sub ?? null,
      },
      update: {
        categoryCode: category.code,
        departmentKey: category.department,
        subDepartmentKey: category.sub ?? null,
      },
    });
    mapped += 1;
  }

  // B3: a source category that mixes medicines with care items is split by product name. Only rows
  // whose category already says `medicine` are considered, so a shampoo filed under cleaning stays put.
  const productOverrides = await seedProductOverrides(file.productRules ?? []);

  return { departments: file.departments.length, subs, mapped, productOverrides, missingCategories };
}

async function seedProductOverrides(rules: SeedProductRule[]): Promise<number> {
  if (!rules.length) return 0;
  const medicineMaps = await prisma.shopCategoryMap.findMany({
    where: { departmentKey: 'medicine' },
    select: { categoryId: true },
  });
  const medicineCategories = new Set(medicineMaps.map((row) => row.categoryId));
  const products = await prisma.catalogProduct.findMany({
    where: { isActive: true, categoryId: { in: [...medicineCategories] } },
    select: { id: true, nameEn: true, nameBn: true },
  });
  const compiled = rules.map((rule) => ({ rule, pattern: new RegExp(rule.match, 'i') }));
  let written = 0;
  for (const product of products) {
    const haystack = `${product.nameEn} ${product.nameBn ?? ''}`;
    const hit = compiled.find(({ pattern }) => pattern.test(haystack));
    if (!hit) continue;
    await prisma.shopProductMap.upsert({
      where: { productId: product.id },
      create: {
        productId: product.id,
        departmentKey: hit.rule.department,
        subDepartmentKey: hit.rule.sub ?? null,
        reason: hit.rule.reason ?? null,
      },
      update: {
        departmentKey: hit.rule.department,
        subDepartmentKey: hit.rule.sub ?? null,
        reason: hit.rule.reason ?? null,
      },
    });
    written += 1;
  }
  return written;
}

if (process.argv[1] && /shop_departments\.seed\.(ts|js)$/.test(process.argv[1])) {
  seedShopDepartments()
    .then((result) => {
      console.log(
        `shop departments: ${result.departments} departments, ${result.subs} sub-departments, ${result.mapped} categories mapped, ${result.productOverrides} product overrides`,
      );
      if (result.missingCategories.length) {
        console.log(`categories in the seed file that do not exist: ${result.missingCategories.join(', ')}`);
      }
    })
    .then(() => process.exit(0))
    .catch((error: unknown) => {
      console.error(error);
      process.exit(1);
    });
}
