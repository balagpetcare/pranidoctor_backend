# ধাপ ৭ — Authority Portal

তারিখ: ২০২৬-১২-১৫
অবস্থা: surveillance backend foundation সম্পন্ন; coverage/ADR/alert workflow স্থগিত

## তৈরি
- GOVT_AUTHORITY scope ও `DISEASE_SURVEILLANCE` AGGREGATE grant guard।
- `AggDiseaseDx` থেকে confirmed/tentative series, min-৫ suppression, audit।
- `/api/portal/authority/disease-surveillance` GET।

## সীমা
- Vaccination/AI coverage, DGDA registration/ADR linkage, admin-approved alert dispatch এবং research grant এই pass-এ সম্পূর্ণ নয়।
