# অগ্রগতি
শেষ হালনাগাদ: ২০২৬-১২-১৫ — দ্বিতীয় পর্যায় P0/P1 বাস্তবায়ন ও পূর্ণ গেট যাচাই
বর্তমান ধাপ: P0/P1 সম্পন্ন; P2–P5 API অসম্পূর্ণ অংশের জন্য পরবর্তী উন্নয়ন

## P0 — অবস্থা: সম্পন্ন
- নতুন `portal-security.test.ts`: [x] org isolation [x] role/type denial [x] grant denial [x] audit/privacy query assertions [x] aggregate suppression
- নতুন test file: ১টি; নতুন test: ৯টি
- গেট: migrate [x] (170 migrations, no pending) validate [x] generate [x] typecheck [x] legacy-lib [x] test [x] (320 files, 2541 passed, 7 skipped; total 2548) web build [x] (561 static pages)
- নোট: step-up/export daily-limit আচরণের service-level test এখনও পৃথকভাবে যোগ করা বাকি; guard ও permission tests বিদ্যমান।

## P1 — অবস্থা: আংশিক সম্পন্ন (মূল পোর্টাল UI routes যোগ করা; পূর্ণ workflow UI নয়)
- Usage auto-load ও loading state: [x]
- Medicine products/reports pages: [x] read-only API-backed page
- Semen catalog page: [x] read-only API-backed page
- Council registry/cases pages: [x] API-backed page; registry submit placeholder এখনও production form নয়
- Authority disease surveillance page: [x] API-backed page
- Portal navigation: [x]
- Full Bengali form validation, detailed tables, retry UX এবং visual screenshot review: [ ]
- P1 gate: backend/web build green; dedicated web test/screenshot gate চালানো হয়নি।

## P2 — অবস্থা: অসম্পূর্ণ
- Medicine reviewer transition: existing Deworm verification service foundation আছে; portal/admin wiring বাকি। enum পরিবর্তন করা হয়নি।

## P3 — অবস্থা: অসম্পূর্ণ
- Council full complaint/case workflow, compliance aggregate, identified access: বাকি।

## P4 — অবস্থা: অসম্পূর্ণ
- Semen bull maker-checker, stock correction, availability/pricing/ticket: বাকি।

## P5 — অবস্থা: অসম্পূর্ণ
- Vaccination/AI coverage, notifiable alerts, DGDA/ADR, admin-approved dispatch: বাকি।

## বাদ/স্থগিত
- Research grant workflow: স্থগিত; বিদ্যমান de-identified grant কাঠামো রাখা হয়েছে।
- SUPPORT navigation সীমা, AdminRoleGrant, mobile ticket: অপেক্ষমাণ; স্পর্শ করা হয়নি।

## অমিল
- HANDOFF-এ Medicine catalog UI-এর verification state বলা হলেও backend enum-এ `IN_REVIEW` নেই; additive metadata-ভিত্তিক state রাখা হয়েছে।
- Council cases বর্তমানে DEIDENTIFIED doctor-registry grant guard ব্যবহার করে; পূর্ণ case-specific workflow না হওয়া পর্যন্ত এটি foundation আচরণ।

## মালিকের করণীয়
- Production-এ migrate চালানোর আগে database host/ownership যাচাই করুন।
- P2–P5-কে launch-complete বলার আগে পূর্ণ workflow ও authorization tests যোগ করতে হবে।
