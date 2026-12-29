# অ্যাপ যে API ব্যবহার করবে

বেস: `/api/mobile/...`, প্রমাণীকরণ: মোবাইল গ্রাহক টোকেন। প্রতিটি ধাপ শুরুর আগে এই ফাইলের তালিকা `feed-formulation.adapter.ts`/সংশ্লিষ্ট adapter থেকে মিলিয়ে নিতে হবে (রিকোয়েস্ট `strict` — অতিরিক্ত ফিল্ড পাঠালে ৪২২)। রেসপন্সের ফিল্ড-নাম কোডিংয়ের আগে একবার আসল রেসপন্স দেখে নিশ্চিত হতে হবে; এখানে শুধু উদ্দেশ্য ও জানা ইনপুট।

## ১. ইনপুট স্কিমা (জানা)
`animal`: `purpose` (DAIRY|FATTENING|GROWING|CALF|DRY_PREGNANT|DRY_OPEN|HEIFER), `breedGroup` (CROSSBRED|EXOTIC), ঐচ্ছিক `bodyWeightKg`, `ageMonths`, `milkKgPerDay`, `milkFatPercent`, `targetAdgKg`, `gestationDay`।

`POST /feed/rations` (strict): `livestockId`*, `animal`*, ঐচ্ছিক `planningDays`, `supply{code:{ownStockKg, ownKgPerDay, ownValueTkPerKg, canPurchase, maxPurchaseKgPerMonth/PerDay}}`, `preferredCodes`, `limitedCodes`, `excludedCodes`, `ingredientCodes` (খালি = পুরো ভাণ্ডার), `customIngredients` (কোড `CUSTOM_…`), `availableKgPerDay`, `requiredMinPercentDm`, `farmerPrices`, `regionKey`।

`POST /feed/analyze`: `livestockId`, `animal`, `amounts[{code, asFedKgPerDay}]` (১–৮০), ঐচ্ছিক `includeSuggestions`।

## ২. রুট তালিকা
| গ্রুপ | রুট | কাজ |
|---|---|---|
| ক্যাটালগ | `GET /feed/ingredients` | প্রকাশিত খাদ্য-উপাদান + তথ্য |
| ভাণ্ডার | `GET/PUT /feed/farm-list`, `POST /feed/farm-list/add` | খামারের খাদ্য-তালিকা (দাম, own/buy/prefer/limited, custom) |
| মজুদ | `GET /feed/store`, `PUT/DELETE /feed/store/item`, `POST /feed/store/ledger`, `POST /feed/store/use-today` | খাদ্য-ভাণ্ডারের মজুদ ও খাতা |
| রেশন | `POST /feed/rations` | ৩ টিয়ার তৈরি (+ `advice`) |
| রেশন | `POST /feed/analyze` | বর্তমান খাওয়ানোর বিশ্লেষণ |
| প্ল্যান | `POST /feed/plan`, `GET /feed/plan/:animalId` | সংরক্ষণ / চালু প্ল্যান + `review` + `changeover` |
| প্ল্যান | `GET /feed/plan/:id` এর nutrition উপ-রুট | প্রাণীর নিজের চাহিদা ও পুষ্টি-সারণি |
| খসড়া | `POST/DELETE /feed/draft` | অসম্পূর্ণ উইজার্ড সংরক্ষণ |
| বাছুর | `POST /feed/pre-weaning`, `GET/POST /feed/milk-calves` | দুধ/স্টার্টার |
| সেকশন | `POST/GET /feed/section-formula`, `GET /feed/farm-plan` | গ্রুপ মিশ্রণ, ওজন-চার্ট |
| আজ | `GET/POST /feed/today` | বেলা-ভিত্তিক খাবার + টিক |
| মিক্স/শপিং | `/feed/mix`, `/feed/shopping` | নিজে ফিড বানানো; কেনার তালিকা |
| PD | `GET /feed/pd-products`, `GET /feed/pd-products/:code`, `/feed/pd-orders` | প্রোডাক্ট পাতা, অর্ডার |
| দাম | `GET/POST /feed/price-proposals` | খামারির দাম-প্রস্তাব |
| কোরবানি | `GET /feed/qurbani/config`, `POST …/overview`, `…/packages`, `…/animals`, `…/plans` | কোরবানি প্রজেক্ট |
| ওজন | `/animals/:id/weight` (GET/POST) | ওজন-গেটের উৎস |

## ৩. ত্রুটি-কোড ও অ্যাপের আচরণ
| কোড / স্ট্যাটাস | মানে | অ্যাপে কী দেখাবে |
|---|---|---|
| ৫০৩ (কোনো ACTIVE সেট নেই) | ডাক্তার সহগ-সেট চালু করেননি | "রেশন সেবা এখনো চালু হয়নি" স্ক্রিন, রিট্রাই নয় |
| `WEIGHT_REQUIRED` / `WEIGHT_STALE` | নিশ্চিত ওজন নেই/পুরোনো | সরাসরি ওজন পাতা, ফিরে এসে আবার হিসাব |
| `FARM_LIBRARY_EMPTY` | ভাণ্ডার খালি | ভাণ্ডার সেটআপ পাতায় নিয়ে যাওয়া |
| `FEED_NOT_IN_LIBRARY` | বাছাই করা খাবার ভাণ্ডারে নেই | ভাণ্ডারে যোগ করে (`/farm-list/add`) তারপর হিসাব — **সংরক্ষণ আগে, হিসাব পরে** |
| `NO_ACTIVE_REQUIREMENT_SET` (৪০৯, সংরক্ষণে) | একই | সাধারণ ত্রুটি + পরে চেষ্টা |
| লক-সংক্রান্ত ৪০৯ (কোড `ration-lock.ts` থেকে) | ১৫ দিনের মধ্যে দানাদার বদল | কারণ বেছে "জরুরি বদল" ডায়ালগ (`emergency.reason/noteBn`) |
| ৪২২ + `problems` | ইনপুট ভুল | ফর্মের ফিল্ডে বার্তা |
| `advice.type = ADD_FEEDS` | খাবার যোগ করলে হবে | "এই খাবারগুলো যোগ করুন" কার্ড → ভাণ্ডারে সংরক্ষণ → আবার হিসাব |
| `advice.type = TARGET_TOO_HIGH` | লক্ষ্য খুব বেশি | `maxMilkKgPerDay` দেখিয়ে কম দুধ দিয়ে আবার চেষ্টা |
| `warnings: PD_BELOW_WEIGHT_RANGE` | গুরুর ওজন-ব্যান্ডের নিচে | সতর্কতা কার্ড (ডোজ নেই) |
| `review.severity` NONE/SOFT/HARD, `suspended`, `removedCodes` | সংরক্ষিত রেশন পুরোনো/স্থগিত | "নতুন নিয়মে হিসাব করুন" কার্ড; স্থগিত হলে দৈনিক খাবারের বদলে ব্যানার |

## ৪. অ্যাপের অবশ্য-পালনীয় নিয়ম
- অ্যাপ কোনো পুষ্টি/ডোজ/খরচ হিসাব করে না; সার্ভারের সংখ্যা দেখায়।
- PD প্রোডাক্টের কোনো দাম/রেসিপি-খরচ ক্লায়েন্টে দেখানো হয় না (সার্ভার দাম ছাড়া দেয়)।
- ভাণ্ডার-সংরক্ষণ → রেশন-হিসাব ক্রম বজায় রাখা (race এড়াতে)।
- সেশন বদলালে (লগআউট/অন্য ইউজার) সব স্টেট মুছে ফেলা; পুরোনো রেসপন্স বাতিল (`generation` কাউন্টার — বিদ্যমান কোডের নিয়ম)।
