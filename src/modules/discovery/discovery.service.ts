import { getPrisma } from '../../shared/database/prisma.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors/index.js';

import type { ModuleService } from '../../shared/module/module.types.js';

import { isDiscoveryNearbyEnabled, discoveryNearbyPilot } from '../../shared/config/infra.flags.js';
import { recordNearbyRequest } from '../../shared/monitoring/metrics/index.js';

import { setToggle } from '../service-flow/presence.service.js';

import { resolveAreaContext, type AreaContext } from './discovery.areas.js';
import { cachedFetch, discoveryCacheKey } from './discovery.cache.js';
import { DISCOVERY_CACHE_TTL, HUB_CATEGORIES, HUB_CATEGORY_BY_KEY } from './discovery.constants.js';
import { mapProviderRow } from './discovery.mapper.js';
import { listPublicOfferings } from './discovery.offerings.js';
import type { DiscoveryRepository } from './discovery.repository.js';
import { searchProviders, type SearchResult } from './discovery.search.js';
import type {
  HubResult,
  ProviderDetail,
  ProviderFilters,
  ProviderKindName,
  ProviderListResult,
  NearbyProviderCard,
} from './discovery.types.js';
import type { NearbyQuery, ProviderListQuery, ProviderSearchQuery } from './discovery.validator.js';

async function requireArea(areaId: string | undefined): Promise<AreaContext | null> {
  if (!areaId) return null;
  const area = await resolveAreaContext(areaId);
  if (!area)
    throw new NotFoundError('AREA_NOT_FOUND', 'The selected area does not exist or is inactive');
  return area;
}

function filtersFromQuery(q: ProviderListQuery): ProviderFilters {
  const def = q.category ? HUB_CATEGORY_BY_KEY.get(q.category) : undefined;
  const kind = def?.kind ?? q.kind;
  if (!kind) {
    // Unreachable: the validator guarantees category or kind.
    throw new NotFoundError('CATEGORY_NOT_FOUND', 'Unknown service category');
  }
  return {
    kind,
    species: def?.species,
    emergencyOnly: def?.emergencyOnly === true || q.emergency === true,
    homeVisitOnly: def?.homeVisitOnly === true || q.homeVisit === true,
    onlineOnly: q.online === true,
  };
}

export class DiscoveryService implements ModuleService {
  readonly name = 'discovery-service';

  constructor(private readonly repository: DiscoveryRepository) {}

  /** Service-hub tiles with live counts for the user's area. Cached 60s per area. */
  async getHub(areaId: string | undefined): Promise<HubResult> {
    const area = await requireArea(areaId);
    return cachedFetch(
      discoveryCacheKey('hub', areaId),
      DISCOVERY_CACHE_TTL.hub,
      async (): Promise<HubResult> => {
        const categories = await Promise.all(
          HUB_CATEGORIES.map(async (def) => {
            const counts = await this.repository.countProviders(
              {
                kind: def.kind,
                species: def.species,
                emergencyOnly: def.emergencyOnly,
                homeVisitOnly: def.homeVisitOnly,
              },
              area
            );
            return {
              key: def.key,
              kind: def.kind,
              labelBn: def.labelBn,
              labelEn: def.labelEn,
              hintBn: def.hintBn,
              total: counts.total,
              online: counts.online,
            };
          })
        );
        return {
          area: area
            ? { id: area.id, name: area.name, nameBn: area.nameBn, type: area.type }
            : null,
          categories,
          generatedAt: new Date().toISOString(),
        };
      }
    );
  }

  async listProviders(q: ProviderListQuery): Promise<ProviderListResult> {
    const area = await requireArea(q.areaId);
    const filters = filtersFromQuery(q);
    const key = discoveryCacheKey(
      'list',
      filters.kind,
      filters.species,
      filters.emergencyOnly,
      filters.homeVisitOnly,
      filters.onlineOnly,
      q.areaId,
      q.sort,
      q.page,
      q.limit
    );

    return cachedFetch(key, DISCOVERY_CACHE_TTL.list, async (): Promise<ProviderListResult> => {
      const { rows, total } = await this.repository.listProviders({
        filters,
        area,
        sort: q.sort,
        page: q.page,
        limit: q.limit,
      });
      const ancestorTypes = area?.ancestorTypes ?? [];
      return {
        items: rows.map((row) => mapProviderRow(filters.kind, row, ancestorTypes)),
        page: q.page,
        limit: q.limit,
        total,
        hasMore: q.page * q.limit < total,
      };
    });
  }

  /** Directory search for the doctor list and the provider list, sorted and paged in the database. */
  async searchProviders(q: ProviderSearchQuery): Promise<SearchResult> {
    const area = await requireArea(q.areaId);
    const pilot = discoveryNearbyPilot();
    const useLivePositions =
      isDiscoveryNearbyEnabled() &&
      (!pilot.only || (q.areaId !== undefined && pilot.areaIds.includes(q.areaId)));
    // About 100 m: close enough for sorting, and neighbours share one cache entry.
    const origin =
      q.lat !== undefined && q.lng !== undefined
        ? { lat: Math.round(q.lat * 1000) / 1000, lng: Math.round(q.lng * 1000) / 1000 }
        : null;
    const { areaId: _areaId, lat: _lat, lng: _lng, ...filters } = q;
    const key = discoveryCacheKey(
      'search',
      JSON.stringify([filters, q.areaId ?? null, origin, useLivePositions])
    );
    return cachedFetch(key, DISCOVERY_CACHE_TTL.list, () =>
      searchProviders({ ...filters, area, origin, useLivePositions })
    );
  }

  async getNearbyProviders(
    q: NearbyQuery
  ): Promise<ProviderListResult & { center: { lat: number; lng: number } }> {
    if (!isDiscoveryNearbyEnabled())
      throw new ForbiddenError('FEATURE_DISABLED', 'Nearby discovery is unavailable');
    const pilot = discoveryNearbyPilot();
    if (pilot.only && (!q.areaId || !pilot.areaIds.includes(q.areaId))) {
      throw new ForbiddenError(
        'PILOT_AREA_REQUIRED',
        'Nearby discovery is unavailable outside pilot areas'
      );
    }
    recordNearbyRequest('success');
    const area = await requireArea(q.areaId);
    const category = q.category ? HUB_CATEGORY_BY_KEY.get(q.category) : undefined;
    const kind = category?.kind ?? q.kind ?? 'DOCTOR';
    const filters: ProviderFilters = {
      kind,
      species: category?.species,
      emergencyOnly: category?.emergencyOnly,
      homeVisitOnly: category?.homeVisitOnly,
    };
    const data = await this.repository.listNearbyProviders({
      filters,
      area,
      sort: 'recommended',
      page: q.page,
      limit: q.limit,
      lat: q.lat,
      lng: q.lng,
      radiusKm: q.radiusKm,
      north: q.north,
      south: q.south,
      east: q.east,
      west: q.west,
    });
    const items: NearbyProviderCard[] = data.rows.map((row) => {
      const lat = Number(row.map_lat);
      const lng = Number(row.map_lng);
      const distanceKm =
        Math.round(
          6371 *
            2 *
            Math.asin(
              Math.min(
                1,
                Math.sqrt(
                  Math.sin(((lat - q.lat) * Math.PI) / 180 / 2) ** 2 +
                    Math.cos((q.lat * Math.PI) / 180) *
                      Math.cos((lat * Math.PI) / 180) *
                      Math.sin(((lng - q.lng) * Math.PI) / 180 / 2) ** 2
                )
              )
            ) *
            100
        ) / 100;
      return {
        ...mapProviderRow(kind, row, area?.ancestorTypes ?? []),
        distanceKm,
        distanceBandKm: distanceKm <= 1 ? 1 : distanceKm <= 2 ? 2 : distanceKm <= 5 ? 5 : 10,
        mapLat: Math.round(lat * 1000) / 1000,
        mapLng: Math.round(lng * 1000) / 1000,
      };
    });
    return {
      items,
      page: q.page,
      limit: q.limit,
      total: data.total,
      hasMore: q.page * q.limit < data.total,
      center: { lat: q.lat, lng: q.lng },
    };
  }
  async getProvider(
    kind: ProviderKindName,
    id: string,
    areaId: string | undefined
  ): Promise<ProviderDetail> {
    const area = await requireArea(areaId);
    return cachedFetch(
      discoveryCacheKey('detail', kind, id, areaId),
      DISCOVERY_CACHE_TTL.detail,
      async (): Promise<ProviderDetail> => {
        const [row, coverageAreas, services] = await Promise.all([
          this.repository.findProvider(kind, id, area),
          this.repository.coverageAreas(kind, id),
          listPublicOfferings(kind, id),
        ]);
        if (!row) throw new NotFoundError('PROVIDER_NOT_FOUND', 'Provider not found');
        return {
          ...mapProviderRow(kind, row, area?.ancestorTypes ?? []),
          bio: row.bio ?? null,
          services: services.map(({ isActive: _isActive, ...rest }) => rest),
          coverageAreas,
        };
      }
    );
  }

  /**
   * Provider heartbeat / go-online switch. Authorisation comes from the database
   * (which profiles does this account own?), never from a client-supplied role or id.
   */
  async setPresence(
    userId: string,
    online: boolean
  ): Promise<{ online: boolean; profiles: Array<{ kind: ProviderKindName; id: string }> }> {
    const profiles = await this.repository.profilesForUser(userId);
    if (profiles.length === 0) {
      throw new ForbiddenError('NOT_A_PROVIDER', 'This account has no service-provider profile');
    }

    const eligible = online ? profiles.filter((p) => p.active) : profiles;
    if (eligible.length === 0) {
      throw new ForbiddenError(
        'PROVIDER_NOT_ACTIVE',
        'Your profile is not active yet. Please wait for approval or contact support.'
      );
    }

    const result = await setToggle(userId, online);
    if (!result.ok) throw new ForbiddenError(result.code, result.message);
    const allowed = online
      ? await getPrisma().providerPresence.findMany({
          where: {
            OR: eligible.map((p) => ({ kind: p.kind, providerId: p.id })),
            adminOnlineAllowed: true,
          },
          select: { kind: true, providerId: true },
        })
      : null;
    return {
      online,
      profiles: eligible
        .filter((p) => !allowed || allowed.some((a) => a.kind === p.kind && a.providerId === p.id))
        .map((p) => ({ kind: p.kind, id: p.id })),
    };
  }
}
