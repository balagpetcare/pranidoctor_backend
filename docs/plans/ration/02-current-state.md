# বর্তমান অবস্থা (২০২৬-১২-২০ যাচাই)

## ১. ব্যাকএন্ড (`pranidoctor-backend/src/modules/feed-formulation`)
`core/` (৫০+ ফাইল, টেস্টসহ) ও `service/` মিলিয়ে ~১৪,৩০০ লাইন। আছে:

| এলাকা | কোথায় | অবস্থা |
|---|---|---|
| LP ইঞ্জিন, ৩ টিয়ার, নীতি | `core/formulate.ts`, `rations.ts`, `requirement.ts`, `simplex.ts` | কোড + টেস্ট আছে |
| ওজন-গেট | `animals/[id]/weight` + গেট ফাংশন | আছে |
| খামারের খাদ্য-ভাণ্ডার | `service/farm-feed-list.ts`, `farm-library.ts`, route `feed/farm-list` | আছে |
| রেশন তৈরি/বিশ্লেষণ/সংরক্ষণ | `feed-formulation.adapter.ts` (`/feed/rations`, `/analyze`, `/plan`, `/draft`) | আছে |
| লক + জরুরি বদল + তদারকি | `core/ration-lock.ts`, `oversight.ts`, `service/oversight.prisma.ts` | কোড আছে; মাইগ্রেশন প্রয়োগ বাকি |
| PD প্রোডাক্ট | `core/pd-products.ts`, route `feed/pd-products`, `pd-orders` | আছে |
| সেকশন ফর্মুলা, আজকের খাবার, মজুদ | `section-formula`, `feed-today`, `farm-feed-store` adapters | আছে |
| মিক্স (ফিড তৈরি), শপিং | `feed-mix`, `feed-shopping` adapters | আছে |
| বাছুর | `core/milk-calf.ts`, `preweaning.ts`, routes `milk-calves`, `pre-weaning` | আছে |
| কোরবানি | `core/qurbani*.ts`, routes `feed/qurbani/*` | আছে |
| কেয়ার-প্ল্যান ধাপে ধাপে বদল | `care-plan.adapter.ts` | আছে |
| অ্যাডমিন ওয়েব | সহগ-সেট, উপাদান, দাম, PD প্রোডাক্ট, কোরবানি, তদারকি | আছে (Larkon ডিজাইন) |

### যা ব্যাকএন্ডে এখনো যাচাই/সম্পন্ন হয়নি
- মাইগ্রেশন প্রয়োগ + `prisma generate`: বিশেষ করে `20261114090000_feed_formulation_engine_core`, `20261130090000_pd_catalog_products`, `20261211100000_feed_oversight_event`।
- ডিভাইসে পূর্ণ `vitest` ও `tsc` একসাথে চালানো (ডিভাইসে tsc মেমরি-সমস্যা; আপনার পিসিতে চালাতে হয়)।
- আসল ক্যাটালগ/আসল খামার দিয়ে এন্ড-টু-এন্ড রান।
- ওজন-রেকর্ড ও মাসিক পুনর্গণনা জব (মাসিক `assessGain`/ট্রানজিশন শিডিউলার API-র সাথে জোড়া নেই — `monthly.ts` ডিভাইসে বসেছে কি না যাচাই লাগবে)।
- ডাক্তারের কাজ: সহগ-সেট ACTIVE করা, উপাদান PUBLISHED + দাম বসানো, সব DRAFT সংখ্যা নিশ্চিত।

## ২. নতুন অ্যাপ (`E:\PraniDoctor\app-user`)
- স্ট্যাক: Flutter, শুধু `flutter_secure_storage`, `shared_preferences`, `material_ui` + লোকাল `telemed_mobile` প্যাকেজ। **কোনো স্টেট-ম্যানেজমেন্ট/রাউটিং লাইব্রেরি নেই** — `AppController extends ChangeNotifier` (`lib/main.dart`) ও `setState`।
- নেটওয়ার্ক: `AuthApi` (`lib/features/auth/auth_api.dart`)। রেশনের জন্য `feedRequest(method, route)` **allowlist-এ মাত্র এই রুটগুলো**:
  - GET: `/feed/farm-list`, `/feed/ingredients`, `/feed/today`, `/feed/section-formula`, `/feed/store`
  - PUT: `/feed/farm-list`, `/feed/store/item`
  - POST: `/feed/analyze`, `/feed/section-formula`, `/feed/today`, `/feed/store/ledger`, `/feed/plan`
- ওজনের জন্য `AuthApi`-তে `/animals/:id/weight` কল আছে (`animal_profile.dart`, `feed_management.dart`)।
- রেশনের ইউআই বলতে একটাই ফাইল: `lib/features/farms/feed_management.dart` (১৮৬০ লাইন; `FeedManagementScreen` + `FeedWorkspace`), সব `Map<String, dynamic>` দিয়ে; হোম ও এন্টারপ্রাইজ ড্যাশবোর্ড থেকে খোলে। কভার করে: ভাণ্ডার, বিদ্যমান রেশন বিশ্লেষণ + বিকল্প, ব্যক্তি/সেকশন সংরক্ষণ, ওজন-চার্ট, মজুদ, দৈনিক খাবার টিক। **ওয়াইজার্ড, ৩ টিয়ারের তুলনা পাতা, কোরবানি, বাছুর, PD প্রোডাক্ট, শপিং, মিক্স, দাম-প্রস্তাব নেই।**
- টেস্ট: ফিড-ফিক্সচার-ভিত্তিক উইজেট টেস্ট আছে; স্টেজিং API-র সাথে এন্ড-টু-এন্ড হয়নি।
- ডিজাইন: `app-user/design/design-system.md`, `screen-specifications.md`; স্পেক: `planning/final/*` (ফিড `PARTIAL` চিহ্নিত — "overlap/deployment contract unresolved")।

## ৩. ফাঁক (গ্যাপ) সারাংশ
1. রেশন-মডিউলের কাঠামো নেই (এক বিশাল ফাইল, টাইপহীন Map)।
2. `/feed/rations` সহ ১৫+ রুট অ্যাপের allowlist-এ নেই।
3. ব্যবহারকারীর দেখা ফলাফল (৩ টিয়ার, পুষ্টি-সারণি, PD কার্ড, রিভিউ/স্থগিত ব্যানার, লক/জরুরি বদল ডায়ালগ) নেই।
4. ত্রুটি-কোড ম্যাপিং (বাংলা বার্তা) কেন্দ্রীয়ভাবে নেই।
5. ব্যাকএন্ড চালু হওয়ার পূর্বশর্ত (ACTIVE সেট ইত্যাদি) পূরণ না হলে অ্যাপে কিছু দেখা যাবে না — অ্যাপে এই অবস্থার জন্য পরিষ্কার "চালু হয়নি" স্ক্রিন লাগবে।
