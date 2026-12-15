# Portal local testing requirements

This table is derived from the portal route adapters and services. A permission check and a dataset grant are both required; removing either must remain a `403`. Company and council records are scoped to the linked organization record.

| Page / API | Organization type | Permission | Dataset grant and minimum level | Required organization link | Demo data / empty behavior |
|---|---|---|---|---|---|
| `/portal` dashboard | All portal types | `dashboard.view` | None | None | Dashboard cards, chart and activity list may show zero/empty state |
| Medicine usage `/portal/medicine` | `MEDICINE_COMPANY` | `usage.view` | `MEDICINE_USAGE` / `AGGREGATE` | `catalogCompanyId` for usage aggregate; `vetCompanyId` for profile/catalog | Aggregate rows are privacy-filtered; show `Insufficient data` when suppressed |
| Medicine products `/portal/medicine/products` | `MEDICINE_COMPANY` | `dashboard.view` GET; `portal.write` POST | `MEDICINE_USAGE` / `AGGREGATE` | `vetCompanyId` | Company-owned brands, vaccines and dewormers; empty list is not an error |
| Medicine quality reports `/portal/medicine/reports` | `MEDICINE_COMPANY` | `dashboard.view` GET; `portal.write` response | Company-owned record scope; no dataset grant in service | `vetCompanyId` | Reports are company-scoped; no reports is an empty state |
| Medicine profile `/api/portal/medicine/profile` | `MEDICINE_COMPANY` | `dashboard.view` | None | `vetCompanyId` | Missing link is a friendly unavailable state |
| Medicine export `/api/portal/medicine/export` | `MEDICINE_COMPANY` | `usage.export` plus step-up | `MEDICINE_USAGE` / `AGGREGATE` | `catalogCompanyId` | Export remains aggregate-only and step-up protected |
| Semen usage `/portal/semen` | `SEMEN_COMPANY` | `usage.view` | `SEMEN_USAGE` / `AGGREGATE` | `semenProviderId` | Aggregate rows are privacy-filtered; show `Insufficient data` when suppressed |
| Semen catalog `/portal/semen/catalog` | `SEMEN_COMPANY` | `dashboard.view` GET; `portal.write` submissions | Provider-owned records; usage aggregate where analytics are shown | `semenProviderId` | Bulls and batches are provider-scoped; empty catalog is an empty state |
| Semen tickets `/portal/semen/tickets` | `SEMEN_COMPANY` | `support.ticket.view` GET; `support.ticket.write` POST/reply | None | `semenProviderId` | Ticket list empty state; ticket-not-found is distinct 404 |
| Semen profile `/api/portal/semen/profile` | `SEMEN_COMPANY` | `dashboard.view` | None | `semenProviderId` | Missing provider is a friendly unavailable state |
| Council registry `/portal/council/registry` | `REGULATOR` | `registry.view` GET; `portal.write` POST | `DOCTOR_REGISTRY` / `DEIDENTIFIED` | None | Empty registry is an empty state; rows are de-identified |
| Council cases `/portal/council/cases` | `REGULATOR` | `cases.view` GET; `cases.recommend` actions | `CASE_REVIEW` / `DEIDENTIFIED` | None | Empty case list is an empty state; identified case opening additionally needs a case-specific `CASE_REVIEW` / `IDENTIFIED` grant with `caseRef` and max 90 days |
| Council compliance `/api/portal/council/compliance` | `REGULATOR` | `cases.view` | `COMPLIANCE` / `AGGREGATE` | None | Minimum group size is 5; suppressed groups show `Insufficient data` |
| Authority disease surveillance `/portal/authority/disease-surveillance` | `GOVT_AUTHORITY` | `usage.view` | `DISEASE_SURVEILLANCE` / `AGGREGATE` | None | Minimum group size is 5; suppressed groups show `Insufficient data` |
| Auth `/portal/login`, `/portal/accept-invite`, `/portal/reset-password` | Portal user | Auth/session guards | None | None | Auth failures are friendly and never expose raw errors |

## Demo fixture rules

`npm run portal:dev-seed` is development-only and refuses non-local database hosts. It creates four clearly named `DEMO` organizations, links the Medicine organization to both `DEMO VetCompany` and `DEMO CatalogMedicineCompany`, links the Semen organization to `DEMO SemenProvider`, and creates only aggregate grants required by the routes. Fixture records are marked `DEMO` and are removable with `npm run portal:dev-reset`. No password or database URL is printed.

The fixture intentionally does not create five rows for every aggregate. Aggregate privacy minimum group size is five; pages must render `Insufficient data` rather than implying precision from a smaller synthetic sample.
