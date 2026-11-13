import type {
  LivestockSpecies,
  VetCompanyStatus,
  MedicineContractType,
  MedicineContractStatus,
  MedicineForm,
  BdFeedAvailability,
  RecommendationReasonCode,
} from '../../../generated/prisma/index.js';

export type VetCompanyView = {
  id: string;
  companyCode: string;
  nameBn: string;
  nameEn: string;
  shortNameEn: string | null;
  licenseNumber: string | null;
  status: VetCompanyStatus;
  contactEmail: string | null;
  contactPhone: string | null;
  websiteUrl: string | null;
  headOfficeAddress: string | null;
  regionCoverageJson: unknown;
  logoUrl: string | null;
  isVerified: boolean;
  verifiedAt: string | null;
  brandCount: number;
  contractCount: number;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type MedicineGenericView = {
  id: string;
  versionId: string;
  genericCode: string;
  genericNameEn: string;
  genericNameBn: string;
  drugClass: string | null;
  antimicrobialClass: string | null;
  therapeuticCategory: string | null;
  species: LivestockSpecies[];
  indicationsJson: unknown;
  contraindicationsJson: unknown;
  prescriptionRequired: boolean;
  bannedSubstance: boolean;
  controlledSubstance: boolean;
  defaultWithdrawalMeatDays: number | null;
  defaultWithdrawalMilkDays: number | null;
  knowledgeEntryId: string | null;
  isActive: boolean;
  brandCount: number;
  createdAt: string;
  updatedAt: string;
};

export type MedicineBrandView = {
  id: string;
  brandCode: string;
  brandNameEn: string;
  brandNameBn: string;
  genericId: string;
  genericCode: string;
  genericNameEn: string;
  companyId: string;
  companyCode: string;
  companyNameEn: string;
  strengthValue: string | null;
  strengthUnit: string | null;
  form: MedicineForm;
  packSizeValue: string | null;
  packSizeUnit: string | null;
  mrpBdt: string | null;
  wholesaleBdt: string | null;
  bdAvailability: BdFeedAvailability;
  regionAvailabilityJson: unknown;
  registrationNumber: string | null;
  registrationExpiry: string | null;
  isActive: boolean;
  discontinuedAt: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type MedicineContractView = {
  id: string;
  contractCode: string;
  contractType: MedicineContractType;
  status: MedicineContractStatus;
  sponsorCompanyId: string | null;
  sponsorCompanyName: string | null;
  organizationId: string | null;
  campaignId: string | null;
  regionScope: string[];
  titleEn: string;
  titleBn: string | null;
  description: string | null;
  priorityScore: number;
  sponsorWeight: string;
  campaignWeight: string;
  regionWeight: string;
  organizationWeight: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
  rulesJson: unknown;
  exclusionsJson: unknown;
  budgetBdt: string | null;
  spentBdt: string;
  brandCount: number;
  createdById: string | null;
  approvedById: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ContractBrandAssociation = {
  id: string;
  contractId: string;
  brandId: string;
  brandCode: string;
  brandNameEn: string;
  boostScore: string;
  exclusiveInContract: boolean;
  createdAt: string;
};

export type RankedBrand = {
  brandId: string;
  brandCode: string;
  brandNameEn: string;
  brandNameBn: string;
  companyId: string;
  companyNameEn: string;
  genericId: string;
  genericNameEn: string;
  totalScore: number;
  baseScore: number;
  contractBoost: number;
  sponsorBoost: number;
  campaignBoost: number;
  regionBoost: number;
  organizationBoost: number;
  availabilityBonus: number;
  pricePenalty: number;
  mrpBdt: string | null;
  form: MedicineForm;
  strengthValue: string | null;
  strengthUnit: string | null;
  reasonCodes: RecommendationReasonCode[];
  contractFactors: ContractFactor[];
  sponsorFactors: SponsorFactor[];
};

export type ContractFactor = {
  contractId: string;
  contractCode: string;
  contractType: MedicineContractType;
  weight: number;
  boostScore: number;
};

export type SponsorFactor = {
  companyId: string;
  companyNameEn: string;
  sponsorWeight: number;
  contribution: number;
};

export type RecommendationResult = {
  genericId: string;
  genericCode: string;
  genericNameEn: string;
  query: string;
  species: LivestockSpecies | null;
  region: string | null;
  rankedBrands: RankedBrand[];
  totalBrands: number;
  confidence: number;
  explainability: RecommendationExplainability;
};

export type RecommendationExplainability = {
  genericFirstApplied: boolean;
  activeContractsCount: number;
  sponsorInfluencePresent: boolean;
  regionMatchApplied: boolean;
  organizationMatchApplied: boolean;
  filters: string[];
  rankingFactors: string[];
};

export type ConflictResolutionResult = {
  winningRuleId: string | null;
  winningRuleType: string;
  resolutionReason: string;
  auditTrail: ConflictAuditEntry[];
  overriddenRules: string[];
};

export type ConflictAuditEntry = {
  ruleId: string;
  ruleType: string;
  priority: number;
  wasOverridden: boolean;
  reason: string;
};

export type CreateVetCompanyInput = {
  companyCode: string;
  nameBn: string;
  nameEn: string;
  shortNameEn?: string | undefined;
  licenseNumber?: string | undefined;
  status?: VetCompanyStatus | undefined;
  contactEmail?: string | undefined;
  contactPhone?: string | undefined;
  websiteUrl?: string | undefined;
  headOfficeAddress?: string | undefined;
  regionCoverageJson?: unknown | undefined;
  logoUrl?: string | undefined;
  sortOrder?: number | undefined;
};

export type UpdateVetCompanyInput = Partial<Omit<CreateVetCompanyInput, 'companyCode'>>;

export type CreateMedicineGenericInput = {
  versionId: string;
  genericCode: string;
  genericNameEn: string;
  genericNameBn: string;
  drugClass?: string | undefined;
  antimicrobialClass?: string | undefined;
  therapeuticCategory?: string | undefined;
  species?: LivestockSpecies[] | undefined;
  indicationsJson?: unknown | undefined;
  contraindicationsJson?: unknown | undefined;
  prescriptionRequired?: boolean | undefined;
  bannedSubstance?: boolean | undefined;
  controlledSubstance?: boolean | undefined;
  defaultWithdrawalMeatDays?: number | undefined;
  defaultWithdrawalMilkDays?: number | undefined;
  knowledgeEntryId?: string | undefined;
  sourceAttributionsJson?: unknown | undefined;
};

export type UpdateMedicineGenericInput = Partial<Omit<CreateMedicineGenericInput, 'genericCode' | 'versionId'>>;

export type CreateMedicineBrandInput = {
  brandCode: string;
  brandNameEn: string;
  brandNameBn: string;
  genericId: string;
  companyId: string;
  strengthValue?: number | undefined;
  strengthUnit?: string | undefined;
  form?: MedicineForm | undefined;
  packSizeValue?: number | undefined;
  packSizeUnit?: string | undefined;
  mrpBdt?: number | undefined;
  wholesaleBdt?: number | undefined;
  bdAvailability?: BdFeedAvailability | undefined;
  regionAvailabilityJson?: unknown | undefined;
  registrationNumber?: string | undefined;
  registrationExpiry?: Date | undefined;
  sortOrder?: number | undefined;
};

export type UpdateMedicineBrandInput = Partial<Omit<CreateMedicineBrandInput, 'brandCode'>>;

export type CreateMedicineContractInput = {
  contractCode: string;
  contractType: MedicineContractType;
  sponsorCompanyId?: string | undefined;
  organizationId?: string | undefined;
  campaignId?: string | undefined;
  regionScope?: string[] | undefined;
  titleEn: string;
  titleBn?: string | undefined;
  description?: string | undefined;
  priorityScore?: number | undefined;
  sponsorWeight?: number | undefined;
  campaignWeight?: number | undefined;
  regionWeight?: number | undefined;
  organizationWeight?: number | undefined;
  effectiveFrom: Date;
  effectiveUntil?: Date | undefined;
  rulesJson?: unknown | undefined;
  exclusionsJson?: unknown | undefined;
  budgetBdt?: number | undefined;
};

export type UpdateMedicineContractInput = Partial<Omit<CreateMedicineContractInput, 'contractCode'>>;

export type RecommendationQuery = {
  genericCode?: string | undefined;
  genericId?: string | undefined;
  query?: string | undefined;
  species?: LivestockSpecies | undefined;
  region?: string | undefined;
  organizationId?: string | undefined;
  customerId?: string | undefined;
  userId?: string | undefined;
  sessionId?: string | undefined;
  limit?: number | undefined;
};
