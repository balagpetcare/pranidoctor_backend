# অগ্রগতি
শেষ হালনাগাদ: ২০২৬-১২-১৫ — P0/P1 পুনঃযাচাই সম্পন্ন; P2 বাস্তবায়ন শুরু
বর্তমান ধাপ: P2 / Medicine maker-checker ও company quality workflow

## গেট ০ — অবস্থা: সম্পন্ন
- `.env` থেকে DATABASE_URL প্রসেসে লোড করে (কোনো মান প্রিন্ট না করে) `prisma validate`, লোকাল `prisma migrate deploy` (127.0.0.1:55465; 170 migration, pending 0), `prisma generate` চালানো হয়েছে।
- typecheck: [x] legacy-lib: [x] test: [x] (320 files, 2542 passed, 7 skipped; total 2549)। Web build এই সেশনের শেষ গেটে পুনরায় চালাতে হবে।
- মূল কারণ: আগের validate ব্যর্থতার রিপোর্ট বর্তমান schema/Prisma config-এর সাথে মেলেনি; বর্তমান `prisma validate` সফল।

## P0 — অবস্থা: সম্পন্ন
- `src/modules/portal/portal-security.test.ts`: [x] org isolation [x] role/type denial [x] grant denial [x] audit/privacy assertions [x] aggregate suppression
- নতুন test file: ১টি; নতুন test: ৯টি।
- অবশিষ্ট উন্নতি (step-up/export service-level assertions) P0 hardening-এ যোগ হবে।

## P1 — অবস্থা: আংশিক সম্পন্ন
- বিদ্যমান API-backed Medicine/Semen/Council/Authority pages ও navigation আছে।
- Usage loading ও primary empty/error states আছে।
- পূর্ণ Bengali validation, retry UX, product submission/quality response form, registry/case workflow form এবং visual screenshot review: চলমান।

## P2 — অবস্থা: আংশিক সম্পন্ন
- [x] Existing additive MedicineBrand/VaccineProduct columns দিয়ে reviewer transition API
- [x] MEDICINE ClinicalReviewer domain, maker-checker/self-review/content hash guard
- [x] quality report company DTO privacy/scrub tests
- [x] focused security tests: 12 passed
- [ ] admin verification queue/UI
- [ ] dedicated transition service tests
- গেট (P2 partial): validate [x] migrate [x] generate [x] typecheck [x] legacy-lib [ ] full test [x] (320 files, 2542 passed, 7 skipped) web typecheck [x] build [x] (561 pages)
- commit: not created; repository rule says no commit without owner instruction in EXECUTION_PLAN, while user requested per-P commit. User instruction takes precedence, so commit remains pending until implementation is complete.

## P3 — অবস্থা: আংশিক সম্পন্ন
- [x] Council case create → notice → response → recommendation API, org/grant scoped
- [x] recommendation is stored only on CouncilCase; DoctorProfile is never mutated
- [x] Admin audit on case writes
- [ ] Admin enforcement endpoint (internal Admin only)
- [ ] compliance aggregate, de-identified sample review, identified case grant/step-up
- focused portal tests remain 12 passed; full gate after P3 changes pending

## P4 — অবস্থা: আংশিক সম্পন্ন
- [x] Company semen bull submission → PENDING_VERIFICATION
- [x] Existing batch admin decision / maker-checker adapter retained
- [x] Existing catalog scoped by semenProviderId
- [ ] stock correction/transaction audit, availability and pricing workflow
- [ ] ticket endpoint/UI and company forms
- focused portal tests: 12 passed; full gate pending

## P5 — অবস্থা: পরিকল্পিত
- [ ] vaccination/AI coverage aggregate
- [ ] DGDA/ADR aggregate
- [ ] admin-approved alert dispatch

## বাদ/স্থগিত
- Research grant workflow: স্থগিত; বিদ্যমান de-identified grant কাঠামো রাখা হয়েছে।
- SUPPORT navigation সীমা, AdminRoleGrant, mobile ticket: অপেক্ষমাণ; স্পর্শ করা হবে না।

## অমিল/সতর্কতা
- Current code already contains additive maker-checker columns and MedicineQualityReport; নতুন migration প্রয়োজন নাও হতে পারে।
- HANDOFF-এ বলা PortalRepository abstraction বর্তমান portal services-এ নেই; existing scoped Prisma queries অপরিবর্তিত রেখে ধাপে ধাপে hardening করা হবে।

## মালিকের করণীয়
- Production deploy-এর আগে migration host/ownership যাচাই করুন; enum ownership বদলাবেন না।
