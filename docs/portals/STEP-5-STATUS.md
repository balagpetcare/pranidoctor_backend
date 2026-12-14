# ধাপ ৫ — Veterinary Council Portal

তারিখ: ২০২৬-১২-১৫
অবস্থা: সম্পন্ন (backend typecheck/legacy gate সফল)

## তৈরি
- `CouncilRegistryEntry`: Council organization scope, license match (`MATCHED`/`NOT_FOUND`), recommendation-only status, audit।
- `CouncilCase`: recommendation workflow-এর additive ভিত্তি; final enforcement DoctorProfile-এ করা হয় না।
- `/api/portal/council/registry` GET/POST এবং `/api/portal/council/cases` GET।
- DEIDENTIFIED grant বাধ্যতামূলক; aggregate/identity policy ভাঙা হয়নি।

## যাচাই
- Migration `20261215100000_council_portal` local deploy হয়েছে।
- `prisma validate`, `prisma generate`, `npm run typecheck`, `npm run typecheck:legacy-lib` সফল।
- Full backend test: 319 test files passed, 1 skipped; 2532 tests passed, 7 skipped।

## সীমা
- বিদ্যমান Complaint/Telemedicine raw data-র পূর্ণ council case ingestion ও compliance aggregate এখনও স্থগিত; raw identity exposure এড়াতে additive case shell রাখা হয়েছে।
