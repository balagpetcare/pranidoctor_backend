-- Live location on customer profile (additive, nullable)
ALTER TABLE "CustomerProfile" ADD COLUMN "latitude" DOUBLE PRECISION,
ADD COLUMN "longitude" DOUBLE PRECISION,
ADD COLUMN "locationCapturedAt" TIMESTAMP(3);
