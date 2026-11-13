-- Master service catalog + approval workflow for provider services.
CREATE TYPE "OfferingApproval" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "ProviderServiceOffering"
  ADD COLUMN "catalogId" TEXT,
  ADD COLUMN "approval" "OfferingApproval" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "approvalNote" TEXT;
CREATE INDEX "ProviderServiceOffering_approval_idx" ON "ProviderServiceOffering"("approval");

CREATE TABLE "ServiceCatalogItem" (
  "id" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "titleBn" VARCHAR(120) NOT NULL,
  "description" VARCHAR(500),
  "category" TEXT NOT NULL,
  "providerKinds" "ProviderKind"[],
  "species" TEXT[],
  "mode" "ProviderServiceMode" NOT NULL,
  "minPriceBdt" DECIMAL(12,2),
  "maxPriceBdt" DECIMAL(12,2),
  "suggestedDurationMinutes" INTEGER,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ServiceCatalogItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServiceCatalogItem_key_key" ON "ServiceCatalogItem"("key");
CREATE INDEX "ServiceCatalogItem_isActive_sortOrder_idx" ON "ServiceCatalogItem"("isActive", "sortOrder");

INSERT INTO "ServiceCatalogItem"
  ("id","key","titleBn","description","category","providerKinds","species","mode","minPriceBdt","maxPriceBdt","suggestedDurationMinutes","sortOrder","updatedAt")
VALUES
('cat_pet_online_consult','pet_online_consult','অনলাইন কনসালটেশন (পোষা প্রাণী)','ভিডিও/অডিও/চ্যাটে পরামর্শ','CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'ONLINE_CONSULTATION',100,3000,15,0,CURRENT_TIMESTAMP),
('cat_pet_home_visit','pet_home_visit','বাড়িতে ভিজিট (পোষা প্রাণী)',NULL,'CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'HOME_VISIT',300,8000,45,10,CURRENT_TIMESTAMP),
('cat_pet_clinic_visit','pet_clinic_visit','ক্লিনিকে চেকআপ',NULL,'CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',200,5000,30,20,CURRENT_TIMESTAMP),
('cat_pet_emergency','pet_emergency','জরুরি সেবা (পোষা প্রাণী)',NULL,'CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'EMERGENCY',500,15000,30,30,CURRENT_TIMESTAMP),
('cat_pet_pyometra','pet_pyometra','পাইমেট্রা অপারেশন','জরায়ুতে পুঁজ জমার অস্ত্রোপচার','SURGERY',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',3000,50000,120,40,CURRENT_TIMESTAMP),
('cat_pet_cesarean','pet_cesarean','সিজারিয়ান সেকশন',NULL,'SURGERY',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',4000,60000,120,50,CURRENT_TIMESTAMP),
('cat_pet_spay','pet_spay','স্পে (স্ত্রী প্রাণীর বন্ধ্যাকরণ)',NULL,'SURGERY',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',2500,40000,90,60,CURRENT_TIMESTAMP),
('cat_pet_neuter','pet_neuter','নিউটার (পুরুষ প্রাণীর বন্ধ্যাকরণ)',NULL,'SURGERY',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',1500,30000,60,70,CURRENT_TIMESTAMP),
('cat_pet_fracture','pet_fracture','হাড় ভাঙা চিকিৎসা',NULL,'SURGERY',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',3000,60000,150,80,CURRENT_TIMESTAMP),
('cat_pet_wound','pet_wound','ক্ষত চিকিৎসা ও ড্রেসিং','উন্ড হিলিং','TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',300,10000,30,90,CURRENT_TIMESTAMP),
('cat_pet_skin','pet_skin','চর্মরোগ চিকিৎসা',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',300,10000,30,100,CURRENT_TIMESTAMP),
('cat_pet_dental','pet_dental','দাঁতের চিকিৎসা ও স্কেলিং',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',800,20000,60,110,CURRENT_TIMESTAMP),
('cat_pet_vaccination','pet_vaccination','টিকাদান (পোষা প্রাণী)',NULL,'VACCINATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',300,5000,15,120,CURRENT_TIMESTAMP),
('cat_pet_deworming','pet_deworming','কৃমিনাশক ও পরজীবী চিকিৎসা',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',100,3000,15,130,CURRENT_TIMESTAMP),
('cat_pet_lab_sample','pet_lab_sample','রক্ত/ল্যাব পরীক্ষার নমুনা সংগ্রহ',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['pet']::TEXT[],'CLINIC_VISIT',200,5000,20,140,CURRENT_TIMESTAMP),
('cat_cg_online_consult','cg_online_consult','অনলাইন কনসালটেশন (গরু-ছাগল)',NULL,'CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['cattle_goat']::TEXT[],'ONLINE_CONSULTATION',50,2000,15,150,CURRENT_TIMESTAMP),
('cat_cg_home_visit','cg_home_visit','খামারে/বাড়িতে ভিজিট (গরু-ছাগল)',NULL,'FIELD',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['cattle_goat']::TEXT[],'HOME_VISIT',300,10000,60,160,CURRENT_TIMESTAMP),
('cat_cg_emergency','cg_emergency','জরুরি সেবা (গরু-ছাগল)',NULL,'CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['cattle_goat']::TEXT[],'EMERGENCY',500,20000,45,170,CURRENT_TIMESTAMP),
('cat_cg_dystocia','cg_dystocia','কঠিন প্রসবে সহায়তা',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['cattle_goat']::TEXT[],'EMERGENCY',1000,30000,90,180,CURRENT_TIMESTAMP),
('cat_cg_mastitis','cg_mastitis','ওলান প্রদাহ (মাস্টাইটিস) চিকিৎসা',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['cattle_goat']::TEXT[],'HOME_VISIT',300,8000,30,190,CURRENT_TIMESTAMP),
('cat_cg_surgery','cg_surgery','সাধারণ অস্ত্রোপচার (গরু-ছাগল)',NULL,'SURGERY',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['cattle_goat']::TEXT[],'HOME_VISIT',1500,50000,120,200,CURRENT_TIMESTAMP),
('cat_pd_online_consult','pd_online_consult','অনলাইন কনসালটেশন (হাঁস-মুরগি)',NULL,'CONSULTATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['poultry_duck']::TEXT[],'ONLINE_CONSULTATION',50,2000,15,210,CURRENT_TIMESTAMP),
('cat_pd_farm_visit','pd_farm_visit','খামার ভিজিট ও রোগ নির্ণয় (হাঁস-মুরগি)',NULL,'FIELD',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['poultry_duck']::TEXT[],'HOME_VISIT',300,10000,60,220,CURRENT_TIMESTAMP),
('cat_pd_vaccination_program','pd_vaccination_program','টিকাদান কর্মসূচি (হাঁস-মুরগি)',NULL,'VACCINATION',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['poultry_duck']::TEXT[],'FIELD_SERVICE',300,10000,60,230,CURRENT_TIMESTAMP),
('cat_pd_postmortem','pd_postmortem','ময়নাতদন্ত (পোস্টমর্টেম)',NULL,'TREATMENT',ARRAY['DOCTOR']::"ProviderKind"[],ARRAY['poultry_duck']::TEXT[],'HOME_VISIT',300,5000,30,240,CURRENT_TIMESTAMP),
('cat_fs_vaccination','fs_vaccination','টিকাদান',NULL,'VACCINATION',ARRAY['DOCTOR','AI_TECHNICIAN','HEALTH_WORKER']::"ProviderKind"[],ARRAY['cattle_goat','poultry_duck']::TEXT[],'FIELD_SERVICE',50,3000,15,250,CURRENT_TIMESTAMP),
('cat_fs_injection','fs_injection','ইনজেকশন প্রয়োগ','ডাক্তারের পরামর্শ অনুযায়ী','FIELD',ARRAY['DOCTOR','AI_TECHNICIAN','HEALTH_WORKER']::"ProviderKind"[],ARRAY['cattle_goat','poultry_duck']::TEXT[],'FIELD_SERVICE',50,2000,15,260,CURRENT_TIMESTAMP),
('cat_fs_saline','fs_saline','স্যালাইন প্রয়োগ','ডাক্তারের পরামর্শ অনুযায়ী','FIELD',ARRAY['DOCTOR','AI_TECHNICIAN','HEALTH_WORKER']::"ProviderKind"[],ARRAY['cattle_goat','poultry_duck']::TEXT[],'FIELD_SERVICE',200,5000,45,270,CURRENT_TIMESTAMP),
('cat_fs_deworming','fs_deworming','কৃমিনাশক খাওয়ানো',NULL,'FIELD',ARRAY['DOCTOR','AI_TECHNICIAN','HEALTH_WORKER']::"ProviderKind"[],ARRAY['cattle_goat','poultry_duck']::TEXT[],'FIELD_SERVICE',50,2000,15,280,CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
