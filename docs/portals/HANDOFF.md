# External Portal — হ্যান্ডঅফ (১৪ ডিসেম্বর ২০২৬)

এই ফাইলটি Claude Project "Prani Doctor"-এর `claude/*` ডকগুলোর সার, যাতে রিপোতে বসেই কাজ করা যায়। কোড আর এই ফাইল না মিললে কোডকে সত্য ধরো এবং মালিককে জানাও।
পুরো মূল ডক Project-এ আছে: all-portals-master-plan-2026-12, portals-foundation-and-data-spec-2026-12, portals-foundation-implementation-status-2026-12, support-portal-implementation-status-2026-12, backend-test-repair-2026-12।

## ১. অনুমোদিত সিদ্ধান্ত (মালিকের)
1. `/portal` আলাদা বাহ্যিক প্যানেল: নিজস্ব cookie (`prani_portal_token`, aud `portal`), নিজস্ব API `/api/portal/*`, নিজস্ব guard।
2. `UserRole.ORG_USER` + `Organization` + `OrganizationMember`। অনুমতি আসে OrganizationMember থেকে (role default + extra − denied − type-forbidden)।
3. Prescription ক্যাটালগ-প্রথম, না মিললে নিয়ন্ত্রিত ফ্রি-টেক্সট ফলব্যাক (ওষুধ ও রোগ)।
4. Semen সেবায় provider ও batch বাধ্যতামূলক; straw ID ঐচ্ছিক; conception ফলাফল ফলোআপে।
5. Veterinary Council শুধু সুপারিশ করে; চূড়ান্ত suspension/enforcement internal Admin করে।
6. Medicine ও Semen কোম্পানি শুধু aggregate, ন্যূনতম ৫ নমুনা। কোম্পানি কখনো `cases.*`/`registry.view` পায় না।
7. Council তিন স্তর: AGGREGATE, DEIDENTIFIED, সময়সীমাযুক্ত IDENTIFIED (caseRef বাধ্যতামূলক, validUntil ≤ ৯০ দিন, SUPER_ADMIN অনুমোদন)।
8. Production database ownership বদলানো যাবে না; শুধু migration note (portal_foundation-এর enum ADD VALUE-এর জন্য DB user-কে enum `UserRole`, `AuthChannel`, `AuthAuditAction`-এর owner হতে হয়, deploy-এর আগে মালিক দেখবেন)।

## ২. যা সম্পন্ন ও যাচাইকৃত (আবার করবে না)
- ধাপ ১–২ Foundation ও ডেটা-কাঠামোকরণ: Organization/Member/Invite/DataAccessGrant, AdminAuditEvent, PortalAccessEvent, OTP লগইন, step-up (১০ মিনিট; export, সদস্য ব্যবস্থাপনা, কেস দেখা), aggregate privacy (min ৫, complementary suppression, ≤২ dimension, ঘণ্টায় ১২০ view, দিনে ১০ export), মাস্কিং helper, নাইটলি aggregate rebuild ০৩:১০ ঢাকা (`PORTAL_AGGREGATES_CRON_ENABLED`), DiseaseCatalog (২২টি অযাচাইকৃত বীজ রোগ), UnmatchedTermQueue, SemenBatch (PENDING_VERIFICATION) ও technician রিপোর্ট, pregnancy-check ফলোআপ, admin পেজ (organizations, unmatched terms, semen batches, portal audit)।
- Portal server-side session revocation: `user_sessions` (channel ORG_PORTAL), JWT `sid` = ২৫৬-বিট র‍্যান্ডম, DB-তে শুধু sha256; logout/org suspend/member deactivate/invite-পাসওয়ার্ড/৫ ভুল OTP-তে revoke; `x-portal-org` অসদস্য হলে ৪০৩; `PORTAL_JWT_SECRET` ≥৩২ অক্ষর, কোনো ফলব্যাক নেই।
- ধাপ ৩ Support (backend + migration `20261214210000_support_portal` + ওয়েব `/admin/support/*`)।
- ৭৬টি পুরনো টেস্ট ঠিক করা হয়েছে।
- শেষ যাচাই: typecheck ও typecheck:legacy-lib ক্লিন; npm test ৩১৯ ফাইল পাস, ২৫৩২ টেস্ট পাস, ফেল ০; web `next build` সফল।

Support নীতি: SLA প্রথম উত্তর URGENT ৬০মি/HIGH ৪ঘ/MEDIUM ২৪ঘ/LOW ৭২ঘ; সাময়িক লক ১–৭২ ঘণ্টা (কারণ ≥১০ অক্ষর, `UserStatus.SUSPENDED`+`lockedUntil`); স্থায়ী suspend শুধু ADMIN/SUPER_ADMIN; স্টাফ অ্যাকাউন্টে সাপোর্ট হাত দেয় না; escalated টিকেট resolve/close শুধু অ্যাডমিন; view-as ১০ মিনিট, শুধু-পড়া, কারণসহ, অডিটেড; ফোন/ইমেইল/নাম মাস্কড, "ফোন দেখুন" অডিটেড; internal নোট আলাদা টেবিলে।

## ৩. বাকি কাজ (ক্রমানুযায়ী; এক ধাপ যাচাই না হলে পরেরটি নয়)

### ধাপ ৪ — Medicine Portal (`Organization` type MEDICINE_COMPANY)
**সংশোধন (কোড-যাচাইকৃত, ১৫ ডিসেম্বর):** `Organization`-এ দুটি আলাদা লিংক আছে: `vetCompanyId` → `VetCompany` (পণ্যের মালিকানা: MedicineBrand/VaccineProduct/DewormProduct-এর `companyId` এই VetCompany-কে নির্দেশ করে) এবং `catalogCompanyId` → `CatalogMedicineCompany` (শুধু ব্যবহার-বিশ্লেষণ `AggMedicineUsage`/`CatalogMedicine`-এর জন্য)। বিস্তারিত `DECISIONS.md`।
1. লগইন/প্রোফাইল ও যাচাই অবস্থা।
2. ক্যাটালগ (শুধু নিজের পণ্য): MedicineBrand, VaccineProduct, DewormProduct; যাচাই অবস্থা (UNVERIFIED/IN_REVIEW/VERIFIED); রেজিস্ট্রেশন মেয়াদ সতর্কতা।
3. পণ্য জমা/সংশোধন: ফর্ম + লেবেল ছবি → বিদ্যমান submit pipeline-এ SUBMITTED (কোম্পানি-উৎস চিহ্নিত) → VET_REVIEWER (জমাদাতা ≠ পর্যালোচক) → FINAL_APPROVER। কোম্পানি কখনো VERIFIED করতে পারে না; যে কোনো সম্পাদনা যাচাই মুছে দেয়।
4. ব্যবহার বিশ্লেষণ (aggregate): মাস × জেলা × প্রজাতি-গ্রুপ, min ৫; ক্যাটালগের বাইরের অংশ আলাদা দেখাবে, লুকাবে না (`agg_medicine_usage`)।
5. স্পনসরশিপ: নিজের MedicineContract-এর অবস্থা, মেয়াদ, বাজেট/খরচ, impression; প্রতিদ্বন্দ্বীর তথ্য নয়।
6. মান/অভিযোগ: ওষুধ-সমস্যার রিপোর্ট (পরিচয় ছাড়া) → কোম্পানির উত্তর → admin পর্যবেক্ষণ।
7. রিপোর্ট ডাউনলোড (লগসহ), ticket, নোটিফিকেশন।
অলঙ্ঘনীয়: স্পনসরশিপ শুধু বিদ্যমান যোগ্য, যাচাইকৃত, গর্ভাবস্থা-নিরাপদ পণ্যের ক্রম বদলায় (`deworm.sponsor.rules`, টেস্টসহ); UI-তে "sponsored" চিহ্ন নেই; কোম্পানিকে পোর্টালে স্পষ্ট জানানো হবে।

### ধাপ ৫ — Veterinary Council Portal (type REGULATOR)
ডেটা: DoctorProfile (licenseNumber, verifiedAt, providerStatus), TelemedPrescription, TelemedConsultationEvent, TelemedVideoCallEvent, Complaint, ContactViolation, ServiceDispute, ClinicalVerificationEvent।
1. ডাক্তার রেজিস্ট্রি: Council নিজের তালিকা আপলোড/যোগ করে → licenseNumber-এর সাথে মিলানো → MATCHED/MISMATCH/NOT_FOUND। Council অবস্থা (সক্রিয়/স্থগিত/বাতিল) **সুপারিশ** হিসেবে সেট করে; প্রয়োগ আমাদের admin করে।
2. অভিযোগ workflow: কেস তৈরি → ডাক্তারকে নোটিশ ও উত্তর → পর্যালোচনা → সিদ্ধান্ত (খারিজ/সতর্কতা/স্থগিত সুপারিশ) → admin প্রয়োগ → সব ধাপ audit।
3. Compliance dashboard (aggregate): withdrawal মানার হার, prescription-required ওষুধ, antibiotic ধরন, telemedicine অনুপাত, ফলোআপ হার, প্রেসক্রিপশন সংশোধন হার, অভিযোগ ও contact violation (`agg_compliance`)।
4. নমুনা পর্যালোচনা (de-identified): খামারির পরিচয় ও পশুর tag সরানো, ডাক্তার শুধু BVC নম্বরে/ছদ্মনামে; মন্তব্য ও রায় সংরক্ষিত; ফ্রি-টেক্সট থেকে ফোন/ইমেইল/লিংক ছাঁকা।
5. IDENTIFIED কেস-অ্যাক্সেস: DataAccessGrant (caseRef, validUntil), SUPER_ADMIN অনুমোদন, প্রতিটি দেখা PortalAccessEvent-এ, step-up লাগবে।
6. Telemedicine নীতি-নিয়ম: BVC Clause X স্পষ্টীকরণের ফল না আসা পর্যন্ত নিয়ম খালি, কোড প্রস্তুত ও কনফিগারযোগ্য।
7. ডাক্তারদের স্বচ্ছতা: শর্তাবলি/অ্যাপে স্পষ্ট বার্তা যে নিয়ন্ত্রক সংস্থা তদারকি করতে পারে।

### ধাপ ৬ — Semen Company Portal (type SEMEN_COMPANY ← `semenProviderId`)
1. প্রোফাইল (লাইসেন্স, যোগাযোগ, এলাকা Organization-এ থাকবে; SemenProvider পাতলাই থাকতে পারে)।
2. Bull ক্যাটালগ: জাত, বংশতালিকা, জন্ম, স্বাস্থ্য সনদ (Brucellosis/TB, ফাইল), ছবি; জমা → যাচাই (maker-checker, `ClinicalReviewer` `domain = "SEMEN"`) → APPROVED।
3. Batch: batchNo, উৎপাদন/মেয়াদ তারিখ, মোট straw/dose, thaw-পরবর্তী motility, সংরক্ষণ শর্ত; অনুমোদন ছাড়া AI অ্যাপে বাছা যাবে না; মেয়াদোত্তীর্ণ নয়।
4. Stock: এলাকা/ডিস্ট্রিবিউটর অনুযায়ী; কোম্পানি সরাসরি বদলায় না — "সংশোধন অনুরোধ" → admin অনুমোদন।
5. ব্যবহার ও ফলাফল (aggregate): জেলা/উপজেলা × জাত × bull; conception হার থাকলে; ফলাফল না থাকলে "অজানা" আলাদা (`agg_semen_usage`)। অযাচাইকৃত (technician-রিপোর্ট করা) batch আলাদা গণনা।
6. সরবরাহ প্রাপ্যতা: অনুরোধ ও প্রতিক্রিয়া সময় ট্র্যাক।
7. দামের তালিকা, রিপোর্ট, ticket।

### ধাপ ৭ — Authority Portal (DLS/DGDA, type GOVT_AUTHORITY)
1. রোগ নজরদারি: DiseaseCatalog code → উপজেলা-ভিত্তিক গণনা, notifiable রোগের সীমা-অতিক্রম সতর্কতা; ছোট সংখ্যা লুকানো (<৫); ডিফল্টে শুধু "নিশ্চিত" নির্ণয়, "সম্ভাব্য" আলাদা সিরিজ (`agg_disease_dx`)।
2. টিকা ও AI কভারেজ: VaccinationEvent, DewormEvent, AiServiceRecord থেকে aggregate।
3. ওষুধ নিবন্ধন যাচাই (DGDA): নিবন্ধন নম্বর/মেয়াদ মিলানো; ADR রিপোর্ট (ধাপ ৪-এর মান-অভিযোগ থেকে)।
4. Antimicrobial ব্যবহার: genericId থেকে।
5. সতর্কতা পাঠানো: নির্দিষ্ট এলাকার ডাক্তার/খামারিদের কাছে, **আমাদের admin অনুমোদনে**।
6. গবেষণা প্রতিষ্ঠান: আলাদা grant, শুধু de-identified, পরে।

### ধাপ ৩-এর অনুসারী
- Export endpoint + step-up dialog UI (portal ও admin দুই দিকে)।
- খোলা সিদ্ধান্ত (মালিকের উত্তর ছাড়া করবে না): (ক) SUPPORT রোল শুধু Support নেভ-সেকশন দেখবে কিনা (এখন অন্য admin মেনুও দেখে); (খ) `AdminRoleGrant` (SUPPORT_MANAGER/AUDITOR); (গ) ডাক্তার/টেকনিশিয়ান অ্যাপ থেকে টিকেট তৈরি।

## ৪. কে কী দেখে (সব পোর্টালে এক নিয়ম)
| ডেটা | Admin | Support | Medicine | Semen | Council | Authority |
|---|---|---|---|---|---|---|
| খামারির পরিচয়/ফোন | হ্যাঁ | মাস্কড | না | না | কেবল স্তর ৩ | না |
| ডাক্তারের পরিচয় | হ্যাঁ | মাস্কড | না | না | BVC নম্বর (২); পূর্ণ (৩) | না |
| প্রেসক্রিপশন বিষয়বস্তু | হ্যাঁ | না | aggregate | না | de-identified (২), পূর্ণ (৩) | aggregate |
| নিজের পণ্য/bull/batch | হ্যাঁ | হ্যাঁ | নিজেরটি | নিজেরটি | রেজিস্ট্রি | নিবন্ধন |
| ব্যবহার পরিসংখ্যান | হ্যাঁ | না | নিজের পণ্য | নিজের bull | aggregate | aggregate |
| রোগ প্রাদুর্ভাব | হ্যাঁ | না | না | না | aggregate | সম্পূর্ণ aggregate |

## ৫. কোডিং কনভেনশন
- Backend: Express 5, TS (`exactOptionalPropertyTypes`), Prisma 7, BullMQ, zod, vitest 4। legacy compat রুট `src/legacy/web/routes/**`। অ্যাডমিন গার্ড `requireAdminApiActor` + `assertAdminCan`। ক্ষমতা `modules/auth/permissions.registry.ts`-এ যোগ করো এবং `permissions.registry.test.ts` আপডেট করো।
- Portal: সব data-access একটি PortalRepository দিয়ে, প্রতিটি query-তে `organizationId`; `/modules/portal/**`-এ সরাসরি `getPrisma()` নিষিদ্ধ। প্রতিটি repo-র জন্য "অন্য org-এর আইডি → ফাঁকা/৪০৪" টেস্ট।
- Aggregate: পোর্টাল raw টেবিল পড়ে না, `agg_*` টেবিল থেকে।
- Web (Next 16): অ্যাডমিন পেজ `src/app/admin/(dashboard)/...`; প্রক্সি `/api/admin/<name>/[[...path]]/route.ts` (`proxyRouteToBackend`); নেভ `components/admin-ui/admin-nav.tsx` (roles ফিল্টার); পেজে `ensureAdminRole`; ডায়ালগ `adminConfirm`/`adminPrompt` (`@/components/admin-ui/admin-dialogs`); টোস্ট `showToast`/`cleanApiMessage` (`@/lib/admin/toast`)। পোর্টাল UI `/portal/*`, API `/api/portal/[...path]`।
- Mobile (Flutter): AI টেকনিশিয়ান অ্যাপে provider/batch নির্বাচক ইতিমধ্যে আছে; Flutter-সংক্রান্ত অসম্পর্কিত সমস্যায় হাত দেবে না।
- নতুন `UserRole`/`AuthChannel`/`AuthAuditAction` মান যোগ করলে `Record<UserRole,…>` ম্যাপগুলো (permissions registry, role.guard ROLE_SLUG_MAP, rbac.service, security/types, partner-guard) আপডেট করতে হয়; typecheck ধরবে।

## ৬. কাজের নিয়ম
1. কোড সরাসরি প্রজেক্ট ফোল্ডারে লেখো; একটি পুরো ধাপ শেষ করে রিপোর্ট করো।
2. মালিকের জন্য সব কমান্ড ONE PowerShell ব্লকে (Windows): `prisma migrate deploy` (লাগলে), `prisma generate`, `npm run typecheck`, `npm run typecheck:legacy-lib`, `npm test`, web `npm run build`। মাইগ্রেশন/build/আসল টেস্ট মালিকের মেশিনে চলে।
3. মালিকের build/test আউটপুট না দেখে পরের ধাপ শুরু করবে না।
4. পেশাদার বাংলা, "ভাই" নয়। যা যাচাই করোনি তা যাচাইকৃত বলবে না।
5. `PORTAL_JWT_SECRET` কখনো প্রিন্ট করবে না বা গিটে দেবে না; backend ও web-এ অভিন্ন। পাসওয়ার্ড/ক্রেডেনশিয়াল লিখবে না।
6. প্রতিটি ধাপ শেষে প্রজেক্ট ডকে স্ট্যাটাস লেখো (বা `docs/portals/`-এ) এবং বাংলায় সংক্ষিপ্ত রিপোর্ট দাও: কী তৈরি, কী যাচাইকৃত, মালিকের করণীয়, খোলা সিদ্ধান্ত।
7. `rm`/`rmdir` নিষিদ্ধ হলে ফাইল `_to_delete/`-এ সরাও এবং জানাও। (`pranidoctor-web\_to_delete` মালিক মুছবেন।)
