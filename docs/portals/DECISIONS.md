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

## নির্ধারিত নিয়ম
- এই তিন সিদ্ধান্ত HANDOFF §১-এর কোনো সিদ্ধান্ত বদলায় না; তাই "কখন থামবে"-র ২ নং শর্ত এগুলোর জন্য ঘটে না।
