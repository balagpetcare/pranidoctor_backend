ALTER TABLE "FarmMember" ADD COLUMN "monthlySalaryTk" DECIMAL(10,2);

CREATE TABLE "FarmAttendance" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "day" DATE NOT NULL,
  "status" VARCHAR(8) NOT NULL,
  "note" VARCHAR(120),
  "recordedByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FarmAttendance_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FarmAttendance_memberId_day_key" ON "FarmAttendance"("memberId", "day");
CREATE INDEX "FarmAttendance_farmId_day_idx" ON "FarmAttendance"("farmId", "day");
ALTER TABLE "FarmAttendance" ADD CONSTRAINT "FarmAttendance_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "FarmMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "FarmPayrollPayment" (
  "id" TEXT NOT NULL,
  "farmId" TEXT NOT NULL,
  "memberId" TEXT NOT NULL,
  "month" VARCHAR(7) NOT NULL,
  "amountTk" DECIMAL(10,2) NOT NULL,
  "ledgerEntryId" TEXT,
  "recordedByCustomerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FarmPayrollPayment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FarmPayrollPayment_memberId_month_key" ON "FarmPayrollPayment"("memberId", "month");
CREATE INDEX "FarmPayrollPayment_farmId_month_idx" ON "FarmPayrollPayment"("farmId", "month");
ALTER TABLE "FarmPayrollPayment" ADD CONSTRAINT "FarmPayrollPayment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "FarmMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
