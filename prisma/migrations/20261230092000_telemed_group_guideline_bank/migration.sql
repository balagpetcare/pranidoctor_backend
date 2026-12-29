-- A Bengali guideline question set for every species group.
--
-- The bank had 84 questions and nine quick sets written around cattle and poultry. A dog, cat,
-- rabbit, pet-bird or other-pet consultation had only the handful of "pet" items that survived the
-- species split, which is not a usable guideline for a small-animal practice.
--
-- What this adds, all additive and idempotent (ON CONFLICT DO NOTHING, so re-running is a no-op):
--   * 30 new questions, six to eight per group, in the existing `pet` category. The category stays
--     the browsable section; the per-species question list is what actually filters, so a dog
--     consultation sees the dog questions and a rabbit consultation does not.
--   * one quick set per group, named "<species> — নির্দেশিকা", each listing the general history
--     questions plus that group's own questions. Sets are additive too: the nine existing sets are
--     untouched.
--
-- The questions are a draft for the veterinary owner to review; `QUESTION-GUIDELINES.md` in the
-- round-2 handoff folder lists the same content with the reasoning for each group.

INSERT INTO "TelemedQuestionItem" ("id","code","categoryId","text","type","options","unit","answerKey","species","sortOrder","isActive","updatedAt") VALUES
  ('qbi_dg_vax','dg_vax',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'কুকুরের কোন কোন টিকা দেওয়া হয়েছে?','multi','["জলাতঙ্ক (Rabies)","DHPP (ডিস্টেম্পার, পারভো, হেপাটাইটিস)","লেপ্টোস্পাইরোসিস","কেনেল কাশি (Bordetella)","কোনোটিই দেওয়া হয়নি"]'::jsonb,NULL,'vaccination','["dog"]'::jsonb,210,true,CURRENT_TIMESTAMP),
  ('qbi_dg_food','dg_food',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'কুকুরকে কী খাবার দেওয়া হয়?','multi','["শুকনো প্যাকেট খাবার","ভেজা প্যাকেট খাবার","ঘরে রান্না করা","কাঁচা মাংস","বাড়ির উচ্ছিষ্ট"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,220,true,CURRENT_TIMESTAMP),
  ('qbi_dg_itch','dg_itch',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'চামড়ায় চুলকানি বা লোম ঝরছে কি?','multi','["নেই","চুলকানি","লোম ঝরছে","গোল গোল টাক","লালচে দাগ"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,230,true,CURRENT_TIMESTAMP),
  ('qbi_dg_ear','dg_ear',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'কানে সমস্যা আছে কি?','single','["নেই","দুর্গন্ধ বা ময়লা","মাথা ঝাঁকায়","কান চুলকায়","ব্যথা করে"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,240,true,CURRENT_TIMESTAMP),
  ('qbi_dg_urine','dg_urine',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'প্রস্রাবে সমস্যা আছে কি?','single','["নেই","বারবার যাচ্ছে","কম যাচ্ছে","রক্তমিশ্রিত","কষ্ট হচ্ছে"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,250,true,CURRENT_TIMESTAMP),
  ('qbi_dg_cough','dg_cough',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'শুকনো কাশি আছে কি?','single','["নেই","মাঝে মাঝে","অনবরত","রাতে বেশি"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,260,true,CURRENT_TIMESTAMP),
  ('qbi_dg_walk','dg_walk',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'হাঁটাচলা কেমন?','single','["স্বাভাবিক","দুর্বল","টলমলে","হাঁটতে চায় না","পা টেনে হাঁটে"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,270,true,CURRENT_TIMESTAMP),
  ('qbi_dg_weight','dg_weight',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'ওজন কমছে কি?','single','["না","সামান্য","অনেক","জানি না"]'::jsonb,NULL,NULL,'["dog"]'::jsonb,280,true,CURRENT_TIMESTAMP),

  ('qbi_ct_vax','ct_vax',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'বিড়ালের কোন কোন টিকা দেওয়া হয়েছে?','multi','["FVRCP (ক্যাট ফ্লু)","জলাতঙ্ক (Rabies)","ফেলাইন লিউকেমিয়া (FeLV)","কোনোটিই দেওয়া হয়নি"]'::jsonb,NULL,'vaccination','["cat"]'::jsonb,290,true,CURRENT_TIMESTAMP),
  ('qbi_ct_food','ct_food',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'বিড়ালকে কী খাবার দেওয়া হয়?','multi','["শুকনো প্যাকেট খাবার","ভেজা প্যাকেট খাবার","ঘরে রান্না","মাছ","দুধ"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,300,true,CURRENT_TIMESTAMP),
  ('qbi_ct_litter','ct_litter',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'প্রস্রাব ও পায়খানা কোথায় করছে?','single','["লিটার বক্সে স্বাভাবিক","লিটার বক্সে যাচ্ছে না","ঘরের অন্য জায়গায়","প্রস্রাব কম হচ্ছে","প্রস্রাবে রক্ত"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,310,true,CURRENT_TIMESTAMP),
  ('qbi_ct_groom','ct_groom',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'নিজেকে পরিষ্কার করছে কি?','single','["স্বাভাবিক","কম","একেবারেই করছে না"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,320,true,CURRENT_TIMESTAMP),
  ('qbi_ct_mouth','ct_mouth',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'মুখে ঘা, লালা বা দুর্গন্ধ আছে কি?','single','["নেই","লালা পড়ছে","মুখে ঘা","দুর্গন্ধ","খেতে কষ্ট হচ্ছে"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,330,true,CURRENT_TIMESTAMP),
  ('qbi_ct_sneeze','ct_sneeze',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'হাঁচি, বা চোখ-নাক দিয়ে স্রাব?','single','["নেই","হাঁচি","চোখ দিয়ে পানি","নাক দিয়ে স্রাব","দুটোই"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,340,true,CURRENT_TIMESTAMP),
  ('qbi_ct_belly','ct_belly',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'পেট ফুলে আছে কি?','single','["না","সামান্য","অনেক","শক্ত লাগে"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,350,true,CURRENT_TIMESTAMP),
  ('qbi_ct_indoor','ct_indoor',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'বিড়াল কোথায় থাকে?','single','["শুধু ঘরে","ঘর ও বাইরে","শুধু বাইরে"]'::jsonb,NULL,NULL,'["cat"]'::jsonb,360,true,CURRENT_TIMESTAMP),

  ('qbi_rb_diet','rb_diet',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'খরগোশকে কী খেতে দেওয়া হয়?','multi','["খড় বা ঘাস (hay)","টাটকা শাকসবজি","পেলেট","দানাদার খাদ্য","ফল বা মিষ্টি জাতীয়"]'::jsonb,NULL,NULL,'["rabbit"]'::jsonb,370,true,CURRENT_TIMESTAMP),
  ('qbi_rb_dung','rb_dung',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'বিষ্ঠা কেমন?','single','["স্বাভাবিক গোল দানা","আগের চেয়ে ছোট বা কম","নরম বা পানির মতো","একেবারেই হচ্ছে না"]'::jsonb,NULL,NULL,'["rabbit"]'::jsonb,380,true,CURRENT_TIMESTAMP),
  ('qbi_rb_teeth','rb_teeth',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'দাঁত বেড়ে গেছে বা লালা পড়ছে?','single','["না","লালা পড়ছে","সামনের দাঁত বেশি বড়","খেতে পারছে না"]'::jsonb,NULL,NULL,'["rabbit"]'::jsonb,390,true,CURRENT_TIMESTAMP),
  ('qbi_rb_breath','rb_breath',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'নাক দিয়ে স্রাব বা শ্বাসকষ্ট?','single','["নেই","হাঁচি","নাক দিয়ে স্রাব","মুখ খুলে শ্বাস নিচ্ছে"]'::jsonb,NULL,NULL,'["rabbit"]'::jsonb,400,true,CURRENT_TIMESTAMP),
  ('qbi_rb_ear','rb_ear',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'কানে সমস্যা আছে কি?','single','["নেই","খুশকি","মাথা একদিকে কাত","কান চুলকায়"]'::jsonb,NULL,NULL,'["rabbit"]'::jsonb,410,true,CURRENT_TIMESTAMP),
  ('qbi_rb_urine','rb_urine',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'প্রস্রাব কমেছে কি?','single','["না","হ্যাঁ","জানি না"]'::jsonb,NULL,NULL,'["rabbit"]'::jsonb,420,true,CURRENT_TIMESTAMP),

  ('qbi_bd_kind','bd_kind',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'পাখির প্রজাতি ও স্থানীয় নাম কী?','text','[]'::jsonb,NULL,'species','["pet_bird"]'::jsonb,430,true,CURRENT_TIMESTAMP),
  ('qbi_bd_feather','bd_feather',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'পালকে কী দেখা যাচ্ছে?','multi','["স্বাভাবিক","উস্কখুস্ক","পালক উঠে যাচ্ছে","রঙ ফ্যাকাশে","গোড়ায় রক্ত","পাখা ঝুলছে"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,440,true,CURRENT_TIMESTAMP),
  ('qbi_bd_voice','bd_voice',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'ডাক বা শব্দ কমে গেছে কি?','single','["স্বাভাবিক","কম","একেবারেই চুপ","শ্বাসে শব্দ হচ্ছে"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,450,true,CURRENT_TIMESTAMP),
  ('qbi_bd_perch','bd_perch',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'দাঁড়ানো ও চলাফেরা কেমন?','single','["স্বাভাবিক","এক পায়ে দাঁড়িয়ে","খাঁচার তলায় বসে","পড়ে যাচ্ছে"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,460,true,CURRENT_TIMESTAMP),
  ('qbi_bd_drop','bd_drop',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'বিষ্ঠার রং ও চেহারা কেমন?','multi','["স্বাভাবিক","সাদা অংশ বেশি","সবুজ","হলুদ","পানির মতো","রক্তমিশ্রিত"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,470,true,CURRENT_TIMESTAMP),
  ('qbi_bd_face','bd_face',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'নাক, চোখ বা মুখে সমস্যা আছে কি?','single','["নেই","নাক দিয়ে স্রাব","চোখ দিয়ে পানি","চোখ বন্ধ করে রাখে","মুখে ঘা"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,480,true,CURRENT_TIMESTAMP),
  ('qbi_bd_food','bd_food',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'পাখিকে কী খেতে দেওয়া হয়?','multi','["সিড মিক্স","পেলেট","ফল ও সবজি","স্প্রাউট","বাড়ির খাবার"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,490,true,CURRENT_TIMESTAMP),
  ('qbi_bd_egg','bd_egg',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'ডিম দিচ্ছে কি?','single','["হ্যাঁ","না","প্রজনন মৌসুম নয়","একেবারেই বন্ধ"]'::jsonb,NULL,NULL,'["pet_bird"]'::jsonb,500,true,CURRENT_TIMESTAMP),

  ('qbi_op_kind','op_kind',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'কোন প্রজাতির প্রাণী?','text','[]'::jsonb,NULL,'species','["other_pet"]'::jsonb,510,true,CURRENT_TIMESTAMP),
  ('qbi_op_home','op_home',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'প্রাণীটি কোথায় রাখা হয়?','single','["টেরারিয়াম বা অ্যাকুরিয়াম","খাঁচা","ঘরে খোলা","বাইরে"]'::jsonb,NULL,NULL,'["other_pet"]'::jsonb,520,true,CURRENT_TIMESTAMP),
  ('qbi_op_heat','op_heat',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'তাপমাত্রা নিয়ন্ত্রণ আছে কি?','single','["হ্যাঁ, ঠিক আছে","না, ঠান্ডা","না, খুব গরম","জানি না"]'::jsonb,NULL,NULL,'["other_pet"]'::jsonb,530,true,CURRENT_TIMESTAMP),
  ('qbi_op_food','op_food',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'খাওয়া কেমন?','single','["স্বাভাবিক","কম","কয়েক দিন ধরে খাচ্ছে না","একেবারেই খাচ্ছে না"]'::jsonb,NULL,NULL,'["other_pet"]'::jsonb,540,true,CURRENT_TIMESTAMP),
  ('qbi_op_skin','op_skin',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'ত্বক বা খোলসে সমস্যা আছে কি?','single','["স্বাভাবিক","খোলস উঠছে না","ঘা","সাদা দাগ বা ছত্রাক"]'::jsonb,NULL,NULL,'["other_pet"]'::jsonb,550,true,CURRENT_TIMESTAMP),
  ('qbi_op_light','op_light',(SELECT id FROM "TelemedQuestionCategory" WHERE code='pet'),'রোদ বা UV আলো পায় কি?','single','["হ্যাঁ, প্রতিদিন","মাঝে মাঝে","না"]'::jsonb,NULL,NULL,'["other_pet"]'::jsonb,560,true,CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "TelemedQuestionSet" ("id","title","itemCodes","sortOrder","isActive","updatedAt") VALUES
  ('qbs_10','গরু / মহিষ — নির্দেশিকা','["g_name", "g_age", "g_sex", "h_since", "h_treated", "v_fever", "f_eat", "f_rumen", "d_stool", "k_udder", "k_milkq", "p_pregnant"]'::jsonb,210,true,CURRENT_TIMESTAMP),
  ('qbs_11','ছাগল / ভেড়া — নির্দেশিকা','["g_name", "g_age", "g_sex", "h_since", "h_treated", "v_fever", "f_eat", "f_rumen", "d_stool", "d_bloat", "m_hoof", "k_udder"]'::jsonb,220,true,CURRENT_TIMESTAMP),
  ('qbs_12','কুকুর — নির্দেশিকা','["g_name", "g_age", "g_sex", "h_since", "h_treated", "dg_vax", "dg_food", "v_fever", "f_eat", "d_stool", "dg_itch", "dg_ear", "dg_urine", "dg_walk"]'::jsonb,230,true,CURRENT_TIMESTAMP),
  ('qbs_13','বিড়াল — নির্দেশিকা','["g_name", "g_age", "g_sex", "h_since", "h_treated", "ct_vax", "ct_food", "v_fever", "f_eat", "d_stool", "ct_litter", "ct_groom", "ct_mouth", "ct_sneeze"]'::jsonb,240,true,CURRENT_TIMESTAMP),
  ('qbs_14','খরগোশ — নির্দেশিকা','["g_name", "g_age", "g_sex", "h_since", "h_treated", "rb_diet", "rb_dung", "f_eat", "v_fever", "rb_teeth", "rb_breath", "rb_ear"]'::jsonb,250,true,CURRENT_TIMESTAMP),
  ('qbs_15','পোষা পাখি — নির্দেশিকা','["bd_kind", "g_age", "g_sex", "h_since", "h_treated", "bd_food", "bd_feather", "bd_voice", "bd_perch", "bd_drop", "bd_face"]'::jsonb,260,true,CURRENT_TIMESTAMP),
  ('qbs_16','অন্যান্য পোষা প্রাণী — নির্দেশিকা','["op_kind", "g_age", "h_since", "op_home", "op_heat", "op_light", "op_food", "op_skin"]'::jsonb,270,true,CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;
