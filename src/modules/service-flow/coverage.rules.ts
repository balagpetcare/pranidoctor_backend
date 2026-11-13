export type AreaNode = { id: string; parentId: string | null };

/** The area itself plus its ancestors (upazila → district → division), nearest first. */
export function areaChain(startId: string | null | undefined, nodes: ReadonlyMap<string, AreaNode>): string[] {
  const out: string[] = [];
  let cur = startId ? nodes.get(startId) : undefined;
  let guard = 0;
  while (cur && guard++ < 8) {
    out.push(cur.id);
    cur = cur.parentId ? nodes.get(cur.parentId) : undefined;
  }
  return out;
}

/**
 * Home / emergency-home visits are offered only where the provider works:
 * a chosen district or upazila of the customer's location, or the exact village (legacy list).
 */
export function providerCovers(args: {
  providerAreaIds: readonly string[];
  providerVillageIds: readonly string[];
  customerChain: readonly string[];
  customerVillageId?: string | null | undefined;
}): boolean {
  if (args.customerChain.some((id) => args.providerAreaIds.includes(id))) return true;
  return !!args.customerVillageId && args.providerVillageIds.includes(args.customerVillageId);
}
