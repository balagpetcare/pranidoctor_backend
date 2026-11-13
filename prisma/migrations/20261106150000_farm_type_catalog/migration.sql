-- Farm.type / Farm.subType become catalog codes (TEXT) instead of fixed enums.
ALTER TABLE "Farm" ALTER COLUMN "type" DROP DEFAULT;
ALTER TABLE "Farm" ALTER COLUMN "type" TYPE TEXT USING "type"::text;
ALTER TABLE "Farm" ALTER COLUMN "type" SET DEFAULT 'OTHER';
ALTER TABLE "Farm" ALTER COLUMN "subType" TYPE TEXT USING "subType"::text;
DROP TYPE "FarmType";
DROP TYPE "FarmSubType";

-- CreateTable
CREATE TABLE "FarmTypeConfig" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "parentCode" TEXT,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "hintBn" TEXT,
    "hintEn" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'ANIMAL',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmTypeConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FarmTypeConfig_code_key" ON "FarmTypeConfig"("code");

-- CreateIndex
CREATE INDEX "FarmTypeConfig_parentCode_sortOrder_idx" ON "FarmTypeConfig"("parentCode", "sortOrder");

-- Default catalog (editable later from the admin panel)
INSERT INTO "FarmTypeConfig" ("id","code","parentCode","labelBn","labelEn","hintBn","hintEn","unit","sortOrder","isActive","updatedAt") VALUES
('farmtype-CATTLE','CATTLE',NULL,'গরুর খামার','Cattle farm',NULL,NULL,'ANIMAL',10,true,CURRENT_TIMESTAMP),
('farmtype-POULTRY','POULTRY',NULL,'মুরগির খামার','Poultry farm',NULL,NULL,'FLOCK',20,true,CURRENT_TIMESTAMP),
('farmtype-DUCK','DUCK',NULL,'হাঁসের খামার','Duck farm',NULL,NULL,'FLOCK',30,true,CURRENT_TIMESTAMP),
('farmtype-GOAT','GOAT',NULL,'ছাগলের খামার','Goat farm',NULL,NULL,'ANIMAL',40,true,CURRENT_TIMESTAMP),
('farmtype-PIGEON','PIGEON',NULL,'কবুতরের খামার','Pigeon farm',NULL,NULL,'FLOCK',50,true,CURRENT_TIMESTAMP),
('farmtype-QUAIL','QUAIL',NULL,'কোয়েলের খামার','Quail farm',NULL,NULL,'FLOCK',60,true,CURRENT_TIMESTAMP),
('farmtype-TURKEY','TURKEY',NULL,'টার্কির খামার','Turkey farm',NULL,NULL,'FLOCK',70,true,CURRENT_TIMESTAMP),
('farmtype-OTHER','OTHER',NULL,'অন্যান্য খামার','Other farm',NULL,NULL,'ANIMAL',900,true,CURRENT_TIMESTAMP),
('farmtype-CATTLE_DAIRY','CATTLE_DAIRY','CATTLE','ডেইরি','Dairy','দুধ উৎপাদনের জন্য','For milk production','ANIMAL',10,true,CURRENT_TIMESTAMP),
('farmtype-CATTLE_FATTENING','CATTLE_FATTENING','CATTLE','ফ্যাটেনিং','Fattening','মোটাতাজাকরণ ও মাংস উৎপাদন','Fattening and meat production','ANIMAL',20,true,CURRENT_TIMESTAMP),
('farmtype-POULTRY_LAYER','POULTRY_LAYER','POULTRY','লেয়ার','Layer','ডিম উৎপাদন','Egg production','FLOCK',10,true,CURRENT_TIMESTAMP),
('farmtype-POULTRY_BROILER','POULTRY_BROILER','POULTRY','ব্রয়লার','Broiler','মাংস উৎপাদন, ব্যাচ ভিত্তিক','Meat production, batch based','FLOCK',20,true,CURRENT_TIMESTAMP),
('farmtype-POULTRY_SONALI','POULTRY_SONALI','POULTRY','সোনালি / কক','Sonali / cock','মাংস উৎপাদন, ব্যাচ ভিত্তিক','Meat production, batch based','FLOCK',30,true,CURRENT_TIMESTAMP);
