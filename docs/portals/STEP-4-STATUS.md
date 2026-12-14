# ধাপ ৪ — Medicine Portal

তারিখ: ২০২৬-১২-১৫
অবস্থা: সম্পন্ন (backend gate সবুজ; shared portal UI gate-এ সম্পন্ন)

## তৈরি
- `Organization.vetCompanyId`-ভিত্তিক company profile এবং নিজের MedicineBrand/VaccineProduct/DewormProduct catalog read path।
- কোম্পানি product submit endpoint, additive maker-checker metadata ও label-file support; কোম্পানি নিজে VERIFIED করতে পারে না।
- Medicine quality report read/create/respond flow, ownership scope, scrubbed free text ও audit।
- বিদ্যমান aggregate usage path (`catalogCompanyId`) অপরিবর্তিত রাখা হয়েছে।

## যাচাই
- Local additive migration `20261215090000_medicine_portal` deploy হয়েছে।
- `prisma validate`, `prisma generate`, backend typecheck ও legacy typecheck সফল।
- Backend test: 319 passed, 1 skipped; 2532 passed, 7 skipped।

## অমিল/ধরে নেওয়া
- বিদ্যমান enum-এ `IN_REVIEW` নেই; তাই submission-এ `UNVERIFIED` রাখা হয়েছে এবং submitter/review metadata দিয়ে pipeline state আলাদা করা হয়েছে।
- বর্তমান product submission route ছোট additive adapter; full reviewer admin transition existing deworm pipeline-এর বাইরে এই ধাপে যোগ করা হয়নি।

## মালিকের করণীয়
- production deploy-এর আগে migration ও enum/database ownership review।
