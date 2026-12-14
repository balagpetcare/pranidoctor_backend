# ধাপ ৬ — Semen Company Portal

তারিখ: ২০২৬-১২-১৫
অবস্থা: backend foundation সম্পন্ন; পূর্ণ UI/stock/availability workflow স্থগিত

## তৈরি
- `Organization.semenProviderId`-ভিত্তিক provider profile।
- নিজের Bull ও SemenBatch catalog পড়া; batch submit-এ provider scope, bull ownership validation ও audit।
- `/api/portal/semen/profile`, `/api/portal/semen/catalog` GET/POST।
- বিদ্যমান approved-only aggregate semen usage অপরিবর্তিত।

## যাচাই
- backend typecheck ও legacy typecheck সফল; full test baseline সফল।

## সীমা
- Bull maker-checker, stock correction request, availability response, price/report/ticket UI এই pass-এ সম্পূর্ণ নয়।
