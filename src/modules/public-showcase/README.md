# Public showcase

These anonymous GET routes are mounted under `/api/public`. Responses use
`{ success: true, data, meta? }`. Lists include `page`, `limit`, `total` and
`hasMore` in `meta`. Invalid queries return the shared validation error and
unpublished or missing details return 404. The routes use the existing search
rate limiter and a short public cache.

| Route | Query |
| --- | --- |
| `/guides` | `locale`, `category`, `page`, `limit` |
| `/guides/categories` | `locale` |
| `/guides/:slug` | `locale` |
| `/bull-stations` | `locale`, `areaId`, `page`, `limit` |
| `/bull-stations/:id` | `locale` |
| `/bull-stations/:id/bulls` | `locale`, `page`, `limit` |
| `/bulls/:id` | `locale` |
| `/products` | `locale`, `category`, `page`, `limit` |
| `/products/:id` | `locale` |
| `/search` | `q`, `types`, `providerKind`, `areaId`, `locale`, `page`, `limit` |

Locale is `bn` or `en`. Search types are a comma-separated subset of
`guide,station,bull,product,provider`. Search requires 2–100 characters.
The public item shape is defined by `PublicItem` in the repository. IDs for
stations, bulls and products refer to their publication records. Guides use
the post slug. Provider IDs and kinds resolve through discovery.

Publication requires an explicitly approved listing with a publication date.
Guides additionally require a named reviewer, a review date after the latest
post update, and an approved, published post. Stations must be active and
verified as a partner or official provider. Bulls must be approved and belong
to a published station. Products must be active, unarchived and free of
pending review. Operational contact details, documents, stock and prices are
excluded from this projection.

The additive migration creates empty tables. No data is seeded and no write
endpoint is exposed. A separate authorized editorial process must populate and
approve records before they appear. Review migration and publication
procedures in a non-production environment before deployment.
