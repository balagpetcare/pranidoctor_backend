import type {
  BdFeedAvailability,
  BreedCategory,
  FeedPriceVolatility,
  LivestockSpecies,
  ProductionStage,
  VkVersionStatus,
} from '../../../generated/prisma/index.js';

export type FeedKnowledgeEntityType =
  | 'FEED_INGREDIENT'
  | 'NUTRIENT_REQUIREMENT'
  | 'RATION_TEMPLATE'
  | 'TOXIC_FEED_ALERT'
  | 'FEEDING_GUIDELINE'
  | 'SEASONAL_CALENDAR'
  | 'ANTINUTRIENT_LIMIT';

export type FeedGraphEdgeType =
  | 'NUTRIENT_FOR'
  | 'CONTAINS'
  | 'TOXICITY_OF'
  | 'ANTINUTRIENT_IN'
  | 'SEASONAL_AVAILABILITY'
  | 'SUBSTITUTES_FOR'
  | 'RESTRICTED_FOR';

export type FeedIngredientComposition = {
  dmPercent: number;
  cpPercent?: number | undefined;
  tdnPercent?: number | undefined;
  ndfPercent?: number | undefined;
  adfPercent?: number | undefined;
  meValueMjPerKg?: number | undefined;
  caPercent?: number | undefined;
  pPercent?: number | undefined;
  cfPercent?: number | undefined;
  eePercent?: number | undefined;
  ashPercent?: number | undefined;
};

export type IngredientMaxInclusion = {
  species: LivestockSpecies;
  productionStage: ProductionStage;
  maxPercentDm: number;
  reason?: string | undefined;
};

export type AntinutrientInfo = {
  compound: string;
  threshold: string;
  effect: string;
  mitigation?: string | undefined;
};

export type SeasonalAvailability = {
  month: number;
  availability: 'high' | 'medium' | 'low' | 'none';
  priceIndex: number;
};

export type FeedIngredientInput = {
  ingredientCode: string;
  localNamesBn: string[];
  localNamesEn?: string[] | undefined;
  composition: FeedIngredientComposition;
  bdAvailability: BdFeedAvailability;
  seasonality?: SeasonalAvailability[] | undefined;
  avgPriceBdtPerKg?: number | undefined;
  priceVolatility?: FeedPriceVolatility | undefined;
  speciesRestrictions?: LivestockSpecies[] | undefined;
  antinutrients?: AntinutrientInfo[] | undefined;
  maxInclusions?: IngredientMaxInclusion[] | undefined;
  feedItemId?: string | undefined;
  sourceAttributions?: string[] | undefined;
};

export type NutrientRequirementInput = {
  species: LivestockSpecies;
  productionStage: ProductionStage;
  breedCategory?: BreedCategory | undefined;
  weightRangeMinKg?: number | undefined;
  weightRangeMaxKg?: number | undefined;
  dmIntakeKgPerDay?: number | undefined;
  dmIntakePercentBw?: number | undefined;
  cpPercentMin?: number | undefined;
  cpPercentMax?: number | undefined;
  tdnPercentMin?: number | undefined;
  meMinMjPerKg?: number | undefined;
  ndfPercentMax?: number | undefined;
  caPercentMin?: number | undefined;
  pPercentMin?: number | undefined;
  milkYieldLiters?: number | undefined;
  adgKg?: number | undefined;
  sourceNotes?: string | undefined;
};

export type ToxicFeedAlertInput = {
  substance: string;
  commonNamesBn: string[];
  commonNamesEn?: string[] | undefined;
  speciesAffected: LivestockSpecies[];
  toxicThreshold: string;
  lethalThreshold?: string | undefined;
  clinicalSignsBn: string[];
  clinicalSignsEn?: string[] | undefined;
  onsetTime?: string | undefined;
  immediateActionBn: string;
  immediateActionEn: string;
  vetRequired?: boolean | undefined;
  relatedIngredientCodes?: string[] | undefined;
  sourceAttributions?: string[] | undefined;
};

export type RationIngredient = {
  ingredientCode: string;
  percentDm: number;
  percentAsFed?: number | undefined;
};

export type RationTemplateInput = {
  templateCode: string;
  templateNameBn: string;
  templateNameEn: string;
  species: LivestockSpecies;
  productionStage: ProductionStage;
  targetProduction?: string | undefined;
  ingredients: RationIngredient[];
  concentrateRatio?: number | undefined;
  roughageRatio?: number | undefined;
  suitabilityNotesBn?: string | undefined;
  suitabilityNotesEn?: string | undefined;
  sourceAttributions?: string[] | undefined;
};

export type SeasonalCalendarInput = {
  month: number;
  regionCode?: string | undefined;
  availableIngredientCodes: string[];
  peakIngredientCodes?: string[] | undefined;
  scarcityIngredientCodes?: string[] | undefined;
  priceIndex?: Record<string, number> | undefined;
  guidelinesBn?: string | undefined;
  guidelinesEn?: string | undefined;
  sourceAttributions?: string[] | undefined;
};

export type FeedKnowledgeGraphEdgeInput = {
  edgeType: FeedGraphEdgeType;
  fromEntitySlug: string;
  toEntitySlug: string;
  weight?: number | undefined;
  labelBn?: string | undefined;
  labelEn?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
};

export type FeedIngredientView = {
  id: string;
  versionId: string;
  ingredientCode: string;
  localNamesBn: string[];
  localNamesEn: string[];
  composition: FeedIngredientComposition;
  bdAvailability: BdFeedAvailability;
  seasonality: SeasonalAvailability[];
  avgPriceBdtPerKg: number | null;
  priceVolatility: FeedPriceVolatility;
  speciesRestrictions: LivestockSpecies[];
  antinutrients: AntinutrientInfo[];
  maxInclusions: IngredientMaxInclusion[];
  feedItemId: string | null;
  status: VkVersionStatus;
  evidenceLevel: string | null;
  confidenceScore: number | null;
};

export type NutrientRequirementView = {
  id: string;
  versionId: string;
  species: LivestockSpecies;
  productionStage: ProductionStage;
  breedCategory: BreedCategory | null;
  weightRange: { minKg: number | null; maxKg: number | null };
  dmIntake: { kgPerDay: number | null; percentBw: number | null };
  cpPercent: { min: number | null; max: number | null };
  tdnPercentMin: number | null;
  meMinMjPerKg: number | null;
  ndfPercentMax: number | null;
  caPercentMin: number | null;
  pPercentMin: number | null;
  productionTargets: { milkYieldLiters: number | null; adgKg: number | null };
  status: VkVersionStatus;
};

export type ToxicFeedAlertView = {
  id: string;
  versionId: string;
  substance: string;
  commonNamesBn: string[];
  commonNamesEn: string[];
  speciesAffected: LivestockSpecies[];
  toxicThreshold: string;
  lethalThreshold: string | null;
  clinicalSignsBn: string[];
  clinicalSignsEn: string[];
  onsetTime: string | null;
  immediateActionBn: string;
  immediateActionEn: string;
  vetRequired: boolean;
  relatedIngredientCodes: string[];
  status: VkVersionStatus;
};

export type FeedStructuredFact = {
  factId: string;
  factType: FeedStructuredFactType;
  species?: LivestockSpecies | undefined;
  productionStage?: ProductionStage | undefined;
  ingredientCode?: string | undefined;
  value: number | string | boolean;
  unit?: string | undefined;
  evidenceLevel: string;
  confidenceScore: number;
  sourceCitation: string;
};

export type FeedStructuredFactType =
  | 'NUTRIENT_CP_PERCENT'
  | 'NUTRIENT_TDN_PERCENT'
  | 'NUTRIENT_DM_INTAKE_KG'
  | 'NUTRIENT_ME_MJ_PER_KG'
  | 'NUTRIENT_NDF_MAX'
  | 'NUTRIENT_CA_MIN'
  | 'NUTRIENT_P_MIN'
  | 'INGREDIENT_COMPOSITION'
  | 'INGREDIENT_PRICE_BDT'
  | 'INGREDIENT_MAX_INCLUSION'
  | 'TOXIC_THRESHOLD'
  | 'FORMULATION_COST';
