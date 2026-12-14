# ধাপ ৪–৭ — দ্বিতীয় পর্যায় (১৫ ডিসেম্বর ২০২৬): অসম্পূর্ণ অংশ সম্পন্ন করা

প্রথম পর্যায়ে (STEP-4..7-STATUS.md) API-ভিত্তি ও গেট সবুজ হয়েছে (২৫৩২ টেস্ট পাস)। এই পর্যায়ে বাকি workflow, UI ও টেস্ট শেষ করে প্রতিটি পোর্টালকে ব্যবহারযোগ্য করো। নিয়ম আগের মতো: HANDOFF.md, DECISIONS.md, EXECUTION_PLAN.md (বিশেষ করে "অবিরাম মোড")। কোড সত্য; অমিল PROGRESS.md-এ লেখো।

## অগ্রাধিকার ক্রম (লঞ্চ ২৫ ডিসেম্বর; ক্রম মানতে হবে)

### P0 — নিরাপত্তা-টেস্ট (সবার আগে; ফিচারের আগে)
লক্ষ্য করো: ফেজ-১-এ টেস্ট সংখ্যা ২৫৩২-ই রয়ে গেছে, অর্থাৎ নতুন কোডের কোনো টেস্ট যোগ হয়নি। প্রতিটি নতুন service/repository-র জন্য vitest লেখো:
- **org isolation:** org A-এর সদস্য org B-এর আইডি দিলে ফাঁকা/৪০৪ (medicine catalog/submission/quality report, semen bull/batch, council case/registry, authority series)।
- **role denial:** ORG_VIEWER/ORG_ANALYST যা পারে না (submission, export, সদস্য ব্যবস্থাপনা) তা অস্বীকৃত; কোম্পানি-টাইপ কখনো `cases.*`/`registry.view` পায় না; শুধু REGULATOR সুপারিশ করে; MEDICINE org semen API পায় না ও উল্টো।
- **audit:** প্রতিটি লেখা/export/কেস-দেখায় `PortalAccessEvent` বা `AdminAuditEvent` তৈরি হয়।
- **privacy:** quality report-এ রিপোর্টার পরিচয় কোম্পানির response-এ নেই; aggregate <৫ লুকানো; authority/council aggregate-এ ব্যক্তি-আইডি নেই; export-এও <৫ প্রযোজ্য; দৈনিক ১০ export সীমা; step-up ছাড়া export অস্বীকৃত।
- **council:** DoctorProfile সরাসরি বদলায় না (শুধু সুপারিশ); DEIDENTIFIED grant ছাড়া অস্বীকৃত।
গেট: `npm test` ফেল ০ এবং টেস্ট সংখ্যা উল্লেখযোগ্য বাড়তে হবে।

### P1 — পোর্টাল UI যাচাই ও সম্পূর্ণ করা
ফেজ-১ রিপোর্টে শুধু API ও step-up dialog বলা আছে। `pranidoctor-web`-এ `/portal` অধীনে প্রতিটি পোর্টালের পেজ আছে কি না কোডে যাচাই করো (এখন কেবল `/portal`, `/portal/login`, `/portal/accept-invite`, `/portal/medicine`, `/portal/semen` পরিচিত)। নেই বা অসম্পূর্ণ হলে বানাও: Medicine (ক্যাটালগ, জমা ফর্ম, quality report তালিকা ও উত্তর, ব্যবহার aggregate, export), Council (রেজিস্ট্রি আপলোড/মিল, কেস তালিকা/বিস্তারিত, compliance), Semen (bull/batch তালিকা-জমা, ব্যবহার aggregate, export), Authority (রোগ নজরদারি তালিকা/সিরিজ)। বাংলা-প্রথম, বিদ্যমান `/portal` শেল ও নিয়মে; step-up dialog সংযুক্ত; SESSION_ENDED-এ লগইনে ফেরা। ডেটা ফাঁকা অবস্থা, লোডিং ও ত্রুটি অবস্থা রাখো। admin-পাশের পেজও লাগলে (council কেস প্রয়োগ, quality report তদারকি) বানাও।

### P2 — Medicine: reviewer transition
সমস্যা: schema enum-এ IN_REVIEW নেই, তাই জমা UNVERIFIED থাকে। **enum-এ মান যোগ করবে না** (production enum ownership)। DewormProduct-এর কলাম-ভিত্তিক অবস্থা (`submittedAt`, `vetReviewedAt`, `vetReviewHash`, ফাইনাল অনুমোদন → `verification`) ব্যবহার করে অবস্থা নির্ণয় করো এবং মিলিয়ে দাও: জমা → VET_REVIEWER (জমাদাতা ≠ পর্যালোচক) → FINAL_APPROVER → VERIFIED; কনটেন্ট সম্পাদনায় যাচাই মুছে যায়; কোম্পানি কখনো VERIFIED করে না। বিদ্যমান DewormProduct review সার্ভিস পুনঃব্যবহার/সাধারণীকরণ। অ্যাডমিনের review queue-তে কোম্পানি-জমা চিহ্নিত দেখাও। টেস্টসহ।

### P3 — Council: পূর্ণ কেস workflow ও compliance
কেস তৈরি (Council/admin) → ডাক্তারকে নোটিশ ও উত্তরের সুযোগ → পর্যালোচনা → সিদ্ধান্ত (খারিজ/সতর্কতা/স্থগিত **সুপারিশ**) → admin প্রয়োগ (শুধু admin DoctorProfile/অ্যাকাউন্ট বদলায়) → সব ধাপ audit। ডাক্তারের দিকে নোটিশ/উত্তরের পথ (কমপক্ষে অ্যাডমিন-মধ্যস্থতায়)। Compliance aggregate dashboard: `agg_compliance` (withdrawal মানার হার, prescription-required, antibiotic ধরন, telemedicine অনুপাত, ফলোআপ, সংশোধন হার, অভিযোগ/contact violation) — min ৫ ও ≤২ dimension। নমুনা পর্যালোচনা (de-identified, ছদ্মনাম, ফ্রি-টেক্সট ছাঁকা)। IDENTIFIED কেস-অ্যাক্সেস (caseRef, ≤৯০ দিন, SUPER_ADMIN অনুমোদন, step-up, প্রতিটি দেখা audit)। BVC Clause X নীতি-নিয়ম খালি কিন্তু কনফিগারযোগ্য।

### P4 — Semen: bull যাচাই, stock সংশোধন
Bull ও batch-এ maker-checker (`ClinicalReviewer` `domain = "SEMEN"`; কোডে ডোমেইন ফিল্ড কীভাবে আছে দেখে নাও; enum লাগলে থামো/কলাম-ভিত্তিক বিকল্প): কোম্পানি জমা → VET_REVIEWER → FINAL_APPROVER → APPROVED; মেয়াদোত্তীর্ণ/অযাচাইকৃত batch অ্যাপে বাছা যায় না। Stock সংশোধন অনুরোধ (কোম্পানি সরাসরি বদলায় না → admin অনুমোদন)। সরবরাহ প্রাপ্যতা/প্রতিক্রিয়া সময় ট্র্যাক। দামের তালিকা ও ticket UI (Support টিকেটে `requesterType = ORGANIZATION` + organizationId)।

### P5 — Authority
টিকা ও AI কভারেজ aggregate (VaccinationEvent, DewormEvent, AiServiceRecord → `agg_*`, min ৫)। Notifiable রোগের সীমা-অতিক্রম সতর্কতা। DGDA নিবন্ধন মিলানো ও ADR সংযোগ (Medicine quality report থেকে aggregate, পরিচয় ছাড়া)। সতর্কতা পাঠানো: authority অনুরোধ করে → **admin অনুমোদন ছাড়া কেউ পায় না** → এলাকা অনুযায়ী ডাক্তার/খামারি নোটিফিকেশন।

### বাদ/স্থগিত (লঞ্চের পরে; PROGRESS.md-এ "স্থগিত" লেখো, বানাবে না)
- Full research-grant workflow (শুধু বিদ্যমান DEIDENTIFIED grant কাঠামো থাকবে)।
- খোলা সিদ্ধান্ত: SUPPORT নেভ সীমা, AdminRoleGrant, মোবাইল টিকেট (এগুলো ছোঁবে না)।

## প্রতিটি P-এর শেষে গেট (EXECUTION_PLAN §গ ও অবিরাম মোড অনুযায়ী)
migrate (লোকাল) → validate → generate → typecheck → typecheck:legacy-lib → npm test (ফেল ০, সংখ্যা বাড়ছে) → web build (নতুন route তালিকায়)। সবুজ না হলে ঠিক করে আবার; হলে পরের P। P0 ও P1 সম্পূর্ণ না হলে P2+ "সম্পন্ন" বলবে না।

## চূড়ান্ত রিপোর্ট
প্রতিটি P-এর অবস্থা (সম্পন্ন/আংশিক/স্থগিত) ও আসল গেট-ফল; নতুন টেস্ট সংখ্যা; কী ব্যবহারযোগ্য (UI সহ) বনাম শুধু API; ধরে নেওয়া সিদ্ধান্ত ও অমিল; মালিকের জন্য একটি PowerShell ব্লক ও production নোট; প্রতিটি P-এর জন্য প্রস্তাবিত git commit বার্তা (commit করবে না)।
