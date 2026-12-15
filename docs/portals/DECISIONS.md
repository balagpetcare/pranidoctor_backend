# ধাপ ৪-এর সিদ্ধান্ত (১৫ ডিসেম্বর ২০২৬) — কোড ও অনুমোদিত পরিকল্পনা থেকে নির্ণীত

এজেন্টের থামার তিনটি প্রশ্নের উত্তর। মালিক অবিরাম এগোনোর নির্দেশ দিয়েছেন, তাই এগুলো কার্যকর। মালিক বদলাতে চাইলে এই ফাইল হালনাগাদ হবে। এগুলো সব additive ও লোকাল; বিদ্যমান ডেটা বদলায় না।

## ১. পণ্যের মালিকানা ও ক্যাটালগ — নতুন mapping লাগবে না
কোডে `Organization.vetCompanyId` (unique) → `VetCompany` আগে থেকেই আছে। `MedicineBrand.companyId`, `VaccineProduct.companyId`, `DewormProduct.companyId` সবই `VetCompany`-কে নির্দেশ করে। অতএব:
- **পণ্য-মালিকানা** (ক্যাটালগ দেখা, জমা, সংশোধন): `Organization.vetCompanyId` দিয়ে, `WHERE companyId = org.vetCompanyId`। সব query PortalRepository-তে org scope সহ।
- **ব্যবহার-বিশ্লেষণ**: বিদ্যমান `Organization.catalogCompanyId` → `CatalogMedicineCompany` + `AggMedicineUsage` পথ অপরিবর্তিত থাকবে।
- একটি MEDICINE_COMPANY org-এ `vetCompanyId` না থাকলে ক্যাটালগ মডিউল খালি/নিষ্ক্রিয় দেখাবে ও admin-কে সংযোগ করতে বলবে। নতুন অর্গ-মডেল বা কলাম বানাবে না।

## ২. Maker-checker — অনুমোদিত
মাস্টার প্ল্যান ধাপ ৪ (৩): কোম্পানি জমা → VET_REVIEWER (জমাদাতা ≠ পর্যালোচক) → FINAL_APPROVER; কোম্পানি কখনো VERIFIED করতে পারে না; যে কোনো কনটেন্ট সম্পাদনা যাচাই মুছে দেয়। `DewormProduct`-এ এই pipeline আছে (`submittedByUserId/At`, `vetReviewedByUserId/At`, `vetReviewHash`) — সেটিই নমুনা।
- `VaccineProduct`-এ একই additive কলাম (`submittedByUserId`, `submittedAt`, `vetReviewedByUserId`, `vetReviewedAt`, `vetReviewHash`) এবং একই সার্ভিস-লজিক; DewormProduct-এর কোড পুনঃব্যবহার/সাধারণীকরণ করো, নকল নয়।
- `MedicineBrand`-এ verification কলাম নেই। একই additive কলাম ও একটি verification enum (বিদ্যমান `VaccineProductVerification` পুনঃব্যবহার, নতুন enum মান না লাগলে)। বিদ্যমান সারির ডিফল্ট UNVERIFIED; **বিদ্যমান ডেটা বা ক্যাটালগে দেখানো আচরণ বদলাবে না** (নতুন কলাম শুধু পোর্টাল-জমার জন্য; বিদ্যমান ব্র্যান্ডকে নতুন নিয়মে লুকিয়ে ফেলবে না)।
- কোম্পানির জমা হলে উৎস চিহ্নিত (`submittedByUserId` + org), অ্যাডমিনের নিজস্ব এন্ট্রি আগের মতোই।
- enum-এ নতুন মান যোগ করা এড়াও (production enum ownership সমস্যা); লাগলে থামো।

## ৩. ওষুধ মান/ADR অভিযোগ — অনুমোদিত (মাস্টার প্ল্যান ধাপ ৪ (৬))
নতুন additive মডেল (নাম প্রস্তাব, কোডের কনভেনশন অনুযায়ী মানিয়ে নাও): `MedicineQualityReport` — `brandId?/vaccineProductId?/dewormProductId?` (অন্তত একটি), `companyId` (VetCompany), `reporterType` (DOCTOR | FARMER | TECHNICIAN), `category` (ADVERSE_REACTION | QUALITY_DEFECT | EFFICACY | PACKAGING | OTHER), `severity`, `description` (ফোন/ইমেইল/লিংক ছাঁকা), `batchNo?`, `status` (NEW | COMPANY_RESPONDED | UNDER_REVIEW | CLOSED), `companyResponse?`, `respondedAt?`, `adminNote?`, `createdAt`।
- **পরিচয় ছাড়া:** কোম্পানি রিপোর্টারের পরিচয় (userId, নাম, ফোন, এলাকা-ভিত্তিক শনাক্তকরণযোগ্য তথ্য) কখনো দেখে না। রিপোর্টার আইডি শুধু অ্যাডমিন-অংশে সংরক্ষিত; কোম্পানি-API response-এ সেই কলাম থাকবে না (স্কিমা/DTO-স্তরে বাদ)। জেলা পর্যায়ের বেশি সূক্ষ্ম এলাকা দেখাবে না।
- রিপোর্ট তৈরি: অ্যাডমিন বা ডাক্তার/অ্যাপ থেকে (এখনকার ধাপে অন্তত অ্যাডমিন + API; মোবাইল UI পরে)। কোম্পানি শুধু নিজের পণ্যের রিপোর্টে উত্তর দিতে পারবে; স্ট্যাটাস CLOSED/UNDER_REVIEW অ্যাডমিন সেট করবে।
- প্রতিটি কাজ `PortalAccessEvent`/`AdminAuditEvent`-এ।

## Decision 4 (15 Dec): Phase 3 approvals

The owner approved the following Phase 3 decisions:

1. Schema: add new tables or additive nullable columns where truly needed, including a must-change-password flag and invite status fields. No enum changes, no changes to existing rows, and no destructive migrations. Each schema change must be recorded here and in production migration notes.
2. Overview and monitoring numbers must be computed from existing organizations, members, invites, sessions, access and audit events, review items, tickets, and cases. Do not add aggregate tables for this purpose.
3. The development mail outbox is in memory only: a ring buffer of the last 50 mails with automatic expiry after 60 minutes. Enable it only when APP_ENV is development or local and no real SMTP is configured. It must be fully disabled in production and staging, with tests proving that its route and page return 404 and that nothing is stored.
4. Force password reset must not set passwords. Revoke all sessions for the member and send a normal reset mail. Locally, that mail appears in the development outbox.
5. Login history and recent actions must use existing PortalAccessEvent and auth audit data.
6. ASCII English applies only to reports, PROGRESS.md, and commit messages. Product UI may use Bengali labels and English titleEn values in UTF-8 source files.
7. Load DATABASE_URL from pranidoctor-backend/.env without printing it. Verify only that the host is localhost or 127.0.0.1, then run local migration deploy and the development seed. Never print the URL or any password.
8. The generated web next-env.d.ts must not be committed. Restore it after builds if needed.

The owner directed this order:

- Finish previous checklist items 7 to 12 first unless already complete: P5 coverage, DGDA and ADR, admin-approved alert dispatch, UI completeness, the full final gate, and the final report.
- Then complete Phase 3 sections A through E: the dedicated External Portals sidebar group, overview dashboard, portal users and organization management, development seed and in-memory development mail outbox, and portal sidebar verification.
- Start with the missing foundations: overview API, portal users and invitation management API, session administration, and password-reset administration.
- Use the persistence loop: record root cause, fix, rerun the whole gate, and repeat up to eight different approaches per problem.
- Use git -C with full paths; check repository top-level and branch before each commit; never touch the parent repository; make one commit per sub-task after a green gate; use additive changes only; use the local database only; print no secrets; never weaken tests; update PROGRESS.md after every sub-step.
- The only valid hard stops are production database or secret involvement, destruction of existing data, direct conflict with DECISIONS.md, or eight different failed approaches to one problem. All other issues require the safest option to be recorded under Owner confirmation needed and work must continue.

This decision supersedes the earlier Phase 3 hard-stop notes about schema approval, local database availability, and Bengali UI text conflict.

