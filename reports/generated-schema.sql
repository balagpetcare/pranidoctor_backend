✓ Lockfile passes supply-chain policies (verified 2d ago)
Lockfile is up to date, resolution step is skipped
Progress: resolved 1, reused 0, downloaded 0, added 0
Packages: +1
+
Progress: resolved 1, reused 1, downloaded 0, added 1, done

Done in 968ms using pnpm v11.9.0
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AnimalWeightMethod" AS ENUM ('TAPE', 'SCALE', 'AI_CAMERA', 'SMART_SCALE');

-- CreateEnum
CREATE TYPE "AnimalWeightMeasurementSource" AS ENUM ('REGISTRATION', 'ANIMAL_DETAIL', 'FATTENING_BRIDGE', 'SMART_SCALE');

-- CreateEnum
CREATE TYPE "AnimalWeightAiJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FatteningBatchStatus" AS ENUM ('DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "FatteningBatchGoalType" AS ENUM ('NORMAL', 'QURBANI');

-- CreateEnum
CREATE TYPE "BatchFeedPlanMode" AS ENUM ('NORMAL', 'FATTENING');

-- CreateEnum
CREATE TYPE "WeightRecordMethod" AS ENUM ('SCALE', 'TAPE', 'ESTIMATE', 'OTHER');

-- CreateEnum
CREATE TYPE "MobileThemePreference" AS ENUM ('SYSTEM', 'LIGHT', 'DARK');

-- CreateEnum
CREATE TYPE "LegalAcceptanceMethod" AS ENUM ('EXPLICIT_BUTTON', 'CHECKBOX_REGISTER', 'PROVIDER_ONBOARDING', 'FORCED_RECONSENT', 'ADMIN_ATTESTED');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ORG_USER', 'ADMIN', 'CUSTOMER', 'DOCTOR', 'AI_TECHNICIAN', 'SUPPORT', 'SUPER_ADMIN', 'HEALTH_WORKER');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION', 'INVITED', 'DELETED');

-- CreateEnum
CREATE TYPE "ProviderStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE', 'UNKNOWN', 'OTHER');

-- CreateEnum
CREATE TYPE "AnimalCategory" AS ENUM ('PET', 'LIVESTOCK', 'OTHER');

-- CreateEnum
CREATE TYPE "AnimalType" AS ENUM ('CATTLE', 'GOAT', 'POULTRY', 'DOG', 'CAT', 'OTHER');

-- CreateEnum
CREATE TYPE "MilkSession" AS ENUM ('MORNING', 'EVENING');

-- CreateEnum
CREATE TYPE "FeedType" AS ENUM ('GRASS', 'STRAW', 'CONCENTRATE', 'MINERAL', 'SILAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "FeedUnit" AS ENUM ('KG', 'BAG', 'BUNDLE', 'LITER', 'OTHER');

-- CreateEnum
CREATE TYPE "FeedCategory" AS ENUM ('ROUGHAGE', 'GREEN', 'CONCENTRATE', 'SUPPLEMENT', 'MINERAL', 'SILAGE', 'CUSTOM');

-- CreateEnum
CREATE TYPE "InventoryType" AS ENUM ('FEED', 'MEDICINE');

-- CreateEnum
CREATE TYPE "MedicineUnit" AS ENUM ('TABLET', 'CAPSULE', 'ML', 'LITER', 'VIAL', 'SACHET', 'TUBE', 'OTHER');

-- CreateEnum
CREATE TYPE "InventoryTransactionType" AS ENUM ('RECEIPT', 'CONSUMPTION', 'ADJUSTMENT', 'RESERVE', 'RELEASE_RESERVE', 'VOID');

-- CreateEnum
CREATE TYPE "InventoryTransactionSourceType" AS ENUM ('MANUAL', 'FEED_RECORD', 'FARM_TREATMENT', 'PRESCRIPTION_ITEM', 'TREATMENT_CASE', 'AI_PLAN');

-- CreateEnum
CREATE TYPE "FinanceType" AS ENUM ('EXPENSE', 'INCOME');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('FEED', 'MEDICINE', 'LABOR', 'EQUIPMENT', 'TRANSPORT', 'OTHER');

-- CreateEnum
CREATE TYPE "IncomeSource" AS ENUM ('MILK_SALES', 'ANIMAL_SALES', 'SUBSIDY', 'SERVICE', 'OTHER');

-- CreateEnum
CREATE TYPE "HealthEventType" AS ENUM ('SYMPTOM', 'DIAGNOSIS', 'DISEASE', 'CHECKUP', 'TREATMENT_REF');

-- CreateEnum
CREATE TYPE "VaccineStatus" AS ENUM ('SCHEDULED', 'DUE', 'OVERDUE', 'COMPLETED');

-- CreateEnum
CREATE TYPE "FarmTreatmentStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupportTicketCategory" AS ENUM ('ACCOUNT', 'BILLING', 'TECHNICAL', 'ANIMAL_HEALTH', 'APP_USAGE', 'OTHER');

-- CreateEnum
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "SupportMessageAuthorType" AS ENUM ('CUSTOMER', 'SUPPORT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SupportRequesterType" AS ENUM ('FARMER', 'DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "PregnancyStatus" AS ENUM ('UNKNOWN', 'NOT_APPLICABLE', 'NOT_PREGNANT', 'PREGNANT');

-- CreateEnum
CREATE TYPE "ServiceRequestType" AS ENUM ('DOCTOR_HOME_VISIT', 'EMERGENCY_DOCTOR', 'AI_SERVICE', 'ONLINE_CONSULTATION_LATER', 'FREE_CONSULTATION');

-- CreateEnum
CREATE TYPE "ServiceRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RequestPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "ServiceRequestEventType" AS ENUM ('CREATED', 'ASSIGNED', 'REASSIGNED', 'ACCEPTED', 'REJECTED', 'STARTED', 'NOTE_ADDED', 'CASE_OPENED', 'CASE_UPDATED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LeadSource" AS ENUM ('AI_CHAT', 'PHONE', 'WEBSITE', 'REFERRAL', 'SOCIAL_MEDIA', 'WALK_IN', 'OTHER');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION_SCHEDULED', 'CONVERTED', 'LOST', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "LeadPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "LeadActivityType" AS ENUM ('CREATED', 'CALLED', 'MESSAGED', 'STATUS_CHANGED', 'ASSIGNED', 'NOTE_ADDED', 'CONVERTED');

-- CreateEnum
CREATE TYPE "TreatmentCaseStatus" AS ENUM ('DRAFT', 'FINALIZED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TreatmentWorkflowStatus" AS ENUM ('ASSIGNED', 'CONSULTATION_STARTED', 'DIAGNOSED', 'PRESCRIBED', 'FOLLOWUP_PENDING', 'CLOSED');

-- CreateEnum
CREATE TYPE "TreatmentFollowupStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TreatmentNoteType" AS ENUM ('PRIVATE', 'SHARED', 'AUDIT');

-- CreateEnum
CREATE TYPE "AiAssistantStatus" AS ENUM ('ACTIVE', 'CLOSED', 'ESCALATED');

-- CreateEnum
CREATE TYPE "AiMessageRole" AS ENUM ('USER', 'ASSISTANT', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AiMemoryKind" AS ENUM ('CONVERSATION', 'CASE_CONTEXT', 'PREFERENCE');

-- CreateEnum
CREATE TYPE "AiRiskBucket" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "AiEscalationReason" AS ENUM ('HIGH_RISK', 'EMERGENCY_SYMPTOM', 'LOW_CONFIDENCE', 'DOCTOR_REQUEST', 'POLICY_REFUSAL');

-- CreateEnum
CREATE TYPE "AiEscalationStatus" AS ENUM ('PENDING_REVIEW', 'QUEUED', 'HANDED_OFF', 'DISMISSED');

-- CreateEnum
CREATE TYPE "VoiceSessionStatus" AS ENUM ('ACTIVE', 'PAUSED', 'CLOSED', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "VoiceSttMode" AS ENUM ('STREAMING', 'UPLOAD');

-- CreateEnum
CREATE TYPE "VoiceBandwidthMode" AS ENUM ('FULL', 'LOW', 'TRANSCRIPT_ONLY');

-- CreateEnum
CREATE TYPE "OfflineConnectivityMode" AS ENUM ('ONLINE', 'DEGRADED', 'OFFLINE');

-- CreateEnum
CREATE TYPE "OfflineSyncEntityType" AS ENUM ('AUTH_SNAPSHOT', 'AREA_DATA', 'CASE_DRAFT', 'VOICE_DRAFT', 'PROFILE', 'OFFLINE_LEAD');

-- CreateEnum
CREATE TYPE "OfflineSyncOperation" AS ENUM ('UPSERT', 'DELETE');

-- CreateEnum
CREATE TYPE "OfflineConflictStrategy" AS ENUM ('SERVER_WINS', 'LOCAL_WINS', 'MERGE_REQUIRED');

-- CreateEnum
CREATE TYPE "OfflineSyncItemStatus" AS ENUM ('PENDING', 'SYNCING', 'SYNCED', 'FAILED', 'DEAD', 'CONFLICT');

-- CreateEnum
CREATE TYPE "OfflineLeadQueueStatus" AS ENUM ('QUEUED', 'UPLOADING', 'SYNCED', 'FAILED');

-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('ACTIVE', 'VOIDED');

-- CreateEnum
CREATE TYPE "BillingStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOIDED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED', 'CANCELLED', 'UNPAID', 'PARTIAL', 'PAID');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'BKASH', 'NAGAD', 'CARD', 'BANK_TRANSFER', 'OTHER', 'ROCKET', 'BANK');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('REQUEST_UPDATE', 'PAYMENT', 'CHAT', 'SYSTEM', 'MARKETING', 'COMPLAINT', 'REVIEW');

-- CreateEnum
CREATE TYPE "ContentApprovalStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'HIDDEN');

-- CreateEnum
CREATE TYPE "AiTechnicianStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CORRECTION', 'APPROVED', 'PUBLISHED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "AiTechnicianDocumentType" AS ENUM ('NID_FRONT', 'NID_BACK', 'PROFILE_PHOTO', 'TRAINING_CERTIFICATE', 'AI_CERTIFICATE', 'COMPANY_ID', 'EXPERIENCE_PROOF', 'OTHER', 'COVER_IMAGE');

-- CreateEnum
CREATE TYPE "AiTechnicianDocumentReviewStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AiTechnicianServiceStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'INACTIVE', 'REJECTED');

-- CreateEnum
CREATE TYPE "AiServiceRequestStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'ON_THE_WAY', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AiTechnicianReviewVisibility" AS ENUM ('VISIBLE', 'HIDDEN');

-- CreateEnum
CREATE TYPE "AiTechnicianComplaintStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AiPaymentStatus" AS ENUM ('UNPAID', 'CASH_PAID', 'MANUAL_PAID', 'DUE', 'REFUNDED');

-- CreateEnum
CREATE TYPE "MobileUploadPurpose" AS ENUM ('PARTNER_DOCUMENT', 'AI_TECHNICIAN_NID_FRONT', 'AI_TECHNICIAN_NID_BACK', 'AI_TECHNICIAN_PROFILE_PHOTO', 'AI_TECHNICIAN_TRAINING_CERTIFICATE', 'AI_TECHNICIAN_AI_CERTIFICATE', 'AI_TECHNICIAN_OTHER', 'CUSTOMER_PROFILE_PHOTO', 'CUSTOMER_COVER_IMAGE', 'ANIMAL_PHOTO', 'ANIMAL_WEIGHT_SCALE_PHOTO', 'ANIMAL_WEIGHT_AI_IMAGE', 'ANIMAL_WEIGHT_AI_VIDEO', 'ADMIN_SEMEN_PROVIDER_LOGO', 'ADMIN_SEMEN_TEMPLATE_COVER', 'ADMIN_SEMEN_TEMPLATE_GALLERY', 'ADMIN_VACCINE_LABEL', 'ADMIN_DEWORM_LABEL', 'ADMIN_ANIMAL_BREED_IMAGE', 'ADMIN_PD_PRODUCT_IMAGE', 'ADMIN_PD_PRODUCT_VIDEO', 'ADMIN_PD_PRODUCT_DOCUMENT', 'DEWORM_DOSE_PROOF', 'AI_TECHNICIAN_COVER_IMAGE', 'PARTNER_PROFILE_PHOTO', 'PARTNER_PROFILE_COVER', 'ADMIN_SEMEN_TEMPLATE_VIDEO', 'AI_SERVICE_INSTANCE_COVER', 'AI_SERVICE_INSTANCE_GALLERY', 'AI_SERVICE_INSTANCE_VIDEO', 'AI_SERVICE_INSTANCE_DOCUMENT', 'SUPPORT_ATTACHMENT', 'SERVICE_OFFERING_IMAGE', 'SERVICE_OFFERING_VIDEO', 'GENERAL_MEDIA', 'MEDICAL_RECORD', 'DIAGNOSTIC_REPORT', 'PRESCRIPTION_ATTACHMENT', 'EDUCATIONAL_CONTENT', 'PRODUCT_MEDIA', 'LIVESTOCK_IMAGE');

-- CreateEnum
CREATE TYPE "ServiceInstanceStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CORRECTION', 'APPROVED', 'REJECTED', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ServiceInstanceMediaKind" AS ENUM ('COVER', 'GALLERY', 'VIDEO_UPLOAD', 'VIDEO_URL', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "ServiceInstanceMediaModerationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ServiceInstanceReviewDecision" AS ENUM ('APPROVE', 'REJECT', 'REQUEST_CORRECTION', 'COMMENT');

-- CreateEnum
CREATE TYPE "ServiceInstanceReviewVisibility" AS ENUM ('INTERNAL', 'WORKER_VISIBLE');

-- CreateEnum
CREATE TYPE "ServiceInstancePublishAction" AS ENUM ('PUBLISH', 'UNPUBLISH', 'ROLLBACK');

-- CreateEnum
CREATE TYPE "ServiceInstanceAuditAction" AS ENUM ('CREATE', 'EDIT', 'SUBMIT', 'REVIEW', 'APPROVE', 'REJECT', 'PUBLISH', 'ARCHIVE', 'ROLLBACK', 'STATUS_CHANGE');

-- CreateEnum
CREATE TYPE "LegalConsentType" AS ENUM ('PRIVACY', 'TERMS', 'AI_PROCESSING', 'VET_ADVICE', 'EMERGENCY_SERVICE');

-- CreateEnum
CREATE TYPE "AuthAuditAction" AS ENUM ('LOGIN_SUCCESS', 'LOGIN_FAILURE', 'LOGOUT', 'OTP_REQUEST', 'OTP_VERIFY_SUCCESS', 'OTP_VERIFY_FAILURE', 'REFRESH_SUCCESS', 'REFRESH_FAILURE', 'PERMISSION_DENIED', 'SESSION_REVOKED', 'ORG_STEP_UP_SENT', 'ORG_STEP_UP_OK', 'ORG_STEP_UP_FAIL', 'DEVICE_REGISTERED', 'DEVICE_REVOKED', 'LEGAL_ACCEPTED');

-- CreateEnum
CREATE TYPE "AuthChannel" AS ENUM ('ORG_PORTAL', 'MOBILE', 'ADMIN_PANEL', 'DOCTOR_PANEL', 'TECHNICIAN_PANEL');

-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SemenProductKind" AS ENUM ('NORMAL', 'SEXED', 'PREMIUM', 'IMPORTED', 'LOCAL', 'OTHER');

-- CreateEnum
CREATE TYPE "SemenProviderVerificationStatus" AS ENUM ('UNVERIFIED', 'PARTNER', 'OFFICIAL');

-- CreateEnum
CREATE TYPE "SemenTemplateApprovalStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SemenTemplateMediaKind" AS ENUM ('COVER', 'GALLERY', 'VIDEO_UPLOAD', 'VIDEO_URL');

-- CreateEnum
CREATE TYPE "UploadedFileStatus" AS ENUM ('ACTIVE', 'DELETED');

-- CreateEnum
CREATE TYPE "AreaType" AS ENUM ('DIVISION', 'DISTRICT', 'UPAZILA', 'UNION', 'VILLAGE', 'SERVICE_AREA');

-- CreateEnum
CREATE TYPE "LivestockSpecies" AS ENUM ('COW', 'GOAT', 'SHEEP', 'CHICKEN', 'DUCK', 'PIGEON', 'BUFFALO', 'HORSE', 'CUSTOM', 'OTHER');

-- CreateEnum
CREATE TYPE "LivestockGender" AS ENUM ('MALE', 'FEMALE', 'UNKNOWN', 'OTHER');

-- CreateEnum
CREATE TYPE "LivestockLifecycleStatus" AS ENUM ('ACTIVE', 'SOLD', 'DECEASED', 'MISSING', 'TRANSFERRED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "LivestockPurpose" AS ENUM ('DAIRY', 'MEAT', 'BREEDING', 'DRAFT', 'PET', 'MIXED', 'OTHER');

-- CreateEnum
CREATE TYPE "LivestockHealthStatus" AS ENUM ('HEALTHY', 'SICK', 'RECOVERING', 'UNDER_OBSERVATION', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "FeedMoistureType" AS ENUM ('DRY', 'WET', 'FRESH');

-- CreateEnum
CREATE TYPE "LivestockHealthRecordType" AS ENUM ('SYMPTOM', 'DIAGNOSIS', 'DISEASE', 'CHECKUP', 'TREATMENT', 'NOTE');

-- CreateEnum
CREATE TYPE "LivestockVaccinationStatus" AS ENUM ('SCHEDULED', 'DUE', 'OVERDUE', 'COMPLETED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "FeedVendorVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "LivestockAuditAction" AS ENUM ('LIVESTOCK_CREATED', 'LIVESTOCK_UPDATED', 'LIVESTOCK_DELETED', 'HEALTH_RECORD_CREATED', 'VACCINATION_CREATED', 'FEED_INVENTORY_UPDATED', 'FEED_CONSUMPTION_CREATED', 'EXPENSE_CREATED');

-- CreateEnum
CREATE TYPE "AiKnowledgeContentType" AS ENUM ('DISEASE', 'MEDICINE', 'VACCINE', 'FEED', 'FARM_MGMT', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "AiKnowledgeAudience" AS ENUM ('FARMER', 'DOCTOR', 'BOTH');

-- CreateEnum
CREATE TYPE "AiKnowledgeStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'VET_APPROVAL', 'CHANGES_REQUESTED', 'PUBLISHED', 'DEPRECATED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AiKnowledgeSourceClass" AS ENUM ('VETERINARY_TEXTBOOK', 'CLINICAL_PROTOCOL', 'BPA_GUIDELINE', 'WPA_GUIDELINE', 'GOVT_LIVESTOCK', 'VACCINE_SCHEDULE', 'MEDICINE_REFERENCE', 'FEED_REFERENCE', 'BREED_REFERENCE', 'EMERGENCY_PROTOCOL');

-- CreateEnum
CREATE TYPE "AiKnowledgeCatalogSourceType" AS ENUM ('PEER_REVIEWED', 'GOVT_EXTENSION', 'TEXTBOOK', 'MANUFACTURER_LABEL', 'FIELD_TRIAL', 'EXPERT_CONSENSUS', 'INTERNAL_SOP');

-- CreateEnum
CREATE TYPE "AiKnowledgeSourceStatus" AS ENUM ('ACTIVE', 'DEPRECATED', 'RETIRED');

-- CreateEnum
CREATE TYPE "AiKnowledgeLicenseType" AS ENUM ('PUBLIC_DOMAIN', 'GOVT_OPEN', 'PURCHASED', 'SUBSCRIPTION', 'PARTNER_MO', 'INTERNAL');

-- CreateEnum
CREATE TYPE "AiKnowledgeDocumentMediaType" AS ENUM ('PDF', 'DOCX', 'CSV', 'JSON', 'HTML', 'API_SNAPSHOT');

-- CreateEnum
CREATE TYPE "AiKnowledgeImportRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AiKnowledgeImportPipelineStage" AS ENUM ('QUEUED', 'INTAKE', 'EXTRACTING', 'EXTRACT_COMPLETE', 'VALIDATING', 'NORMALIZING', 'DEDUPING', 'VERSIONING', 'ROUTING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "AiKnowledgeImportJobStage" AS ENUM ('IMPORT', 'VALIDATE', 'NORMALIZE', 'DEDUP', 'VERSION', 'ROUTE');

-- CreateEnum
CREATE TYPE "AiKnowledgeImportJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'RETRY_SCHEDULED');

-- CreateEnum
CREATE TYPE "AiKnowledgeValidationItemStatus" AS ENUM ('PENDING', 'PASSED', 'FAILED', 'WAIVED');

-- CreateEnum
CREATE TYPE "AiKnowledgeReviewStage" AS ENUM ('EDITORIAL', 'VET');

-- CreateEnum
CREATE TYPE "AiKnowledgeReviewDecision" AS ENUM ('APPROVE', 'REQUEST_CHANGES', 'REJECT');

-- CreateEnum
CREATE TYPE "AiKnowledgeEvidenceLevel" AS ENUM ('L1', 'L2', 'L3', 'L4', 'L5');

-- CreateEnum
CREATE TYPE "AiKnowledgeClinicalRiskTier" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AiKnowledgeChunkStage" AS ENUM ('STAGING', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "AiKnowledgeEmbeddingStatus" AS ENUM ('PENDING', 'READY', 'FAILED', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "SmartRecommendationType" AS ENUM ('VACCINE', 'DEWORM', 'FEED', 'PREGNANCY', 'FARM', 'HEALTH', 'INVENTORY');

-- CreateEnum
CREATE TYPE "SmartRecommendationStatus" AS ENUM ('PENDING', 'DISMISSED', 'COMPLETED', 'SNOOZED');

-- CreateEnum
CREATE TYPE "AiPromptStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AiAlertPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AiAlertStatus" AS ENUM ('PENDING', 'DELIVERED', 'DISMISSED', 'SNOOZED');

-- CreateEnum
CREATE TYPE "VkKnowledgeDomain" AS ENUM ('DISEASE', 'MEDICINE', 'VACCINE', 'FEED', 'BREED', 'REPRODUCTION', 'EMERGENCY', 'CLINICAL_PROTOCOL', 'REGULATORY_BD', 'FARM_MGMT');

-- CreateEnum
CREATE TYPE "VkVersionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'VET_APPROVAL', 'CHANGES_REQUESTED', 'PUBLISHED', 'DEPRECATED', 'REJECTED');

-- CreateEnum
CREATE TYPE "VkReviewStage" AS ENUM ('EDITORIAL', 'LANGUAGE_BN', 'LANGUAGE_EN', 'DOMAIN_LEAD', 'VET');

-- CreateEnum
CREATE TYPE "VkChangeRequestSeverity" AS ENUM ('MINOR', 'MAJOR', 'BLOCKING');

-- CreateEnum
CREATE TYPE "VkChangeRequestStatus" AS ENUM ('OPEN', 'RESOLVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VkGovernanceConflictType" AS ENUM ('C1', 'C2', 'C3', 'C4', 'C5', 'C6');

-- CreateEnum
CREATE TYPE "VkGovernanceConflictStatus" AS ENUM ('OPEN', 'ESCALATED', 'RESOLVED', 'OVERRIDDEN');

-- CreateEnum
CREATE TYPE "VkEvidenceAssessmentMethod" AS ENUM ('INGEST_HEURISTIC', 'EDITORIAL_REVIEW', 'VET_REVIEW', 'SYSTEMATIC_REVIEW');

-- CreateEnum
CREATE TYPE "VkConfidenceComputedBy" AS ENUM ('INGEST_PIPELINE', 'REVIEW_WORKFLOW', 'PUBLISH_JOB', 'ADMIN_RECOMPUTE');

-- CreateEnum
CREATE TYPE "BdFeedAvailability" AS ENUM ('WIDELY_AVAILABLE', 'SEASONALLY_AVAILABLE', 'REGIONAL_LIMITED', 'IMPORT_DEPENDENT', 'RARELY_AVAILABLE');

-- CreateEnum
CREATE TYPE "FeedPriceVolatility" AS ENUM ('STABLE', 'MODERATE', 'HIGH', 'VERY_HIGH');

-- CreateEnum
CREATE TYPE "ProductionStage" AS ENUM ('CALF_PRE_WEANING', 'CALF_POST_WEANING', 'GROWING', 'FATTENING', 'DRY_COW', 'EARLY_LACTATION', 'MID_LACTATION', 'LATE_LACTATION', 'MAINTENANCE', 'BREEDING', 'PREGNANT', 'LATE_PREGNANT', 'LAYING', 'BROODING', 'STARTER', 'FINISHER');

-- CreateEnum
CREATE TYPE "BreedCategory" AS ENUM ('LOCAL_DESI', 'CROSSBRED', 'EXOTIC_PURE', 'INDIGENOUS_IMPROVED');

-- CreateEnum
CREATE TYPE "FeedAdvisorSessionState" AS ENUM ('CREATED', 'CONTEXT_GATHERING', 'ANALYZING', 'FORMULATING', 'COMPLETE', 'ESCALATED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "FormulationStatus" AS ENUM ('PENDING', 'OPTIMIZING', 'COMPLETED', 'FAILED', 'INFEASIBLE');

-- CreateEnum
CREATE TYPE "FeedKnowledgeEntityType" AS ENUM ('FEED_INGREDIENT', 'NUTRIENT_REQUIREMENT', 'RATION_TEMPLATE', 'TOXIC_FEED_ALERT', 'FEEDING_GUIDELINE', 'SEASONAL_CALENDAR', 'ANTINUTRIENT_LIMIT');

-- CreateEnum
CREATE TYPE "VetCompanyStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION');

-- CreateEnum
CREATE TYPE "MedicineContractType" AS ENUM ('SPONSOR', 'CAMPAIGN', 'ORGANIZATION', 'REGIONAL');

-- CreateEnum
CREATE TYPE "MedicineContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MedicineForm" AS ENUM ('TABLET', 'CAPSULE', 'INJECTION', 'POWDER', 'LIQUID', 'BOLUS', 'OINTMENT', 'SPRAY', 'OTHER');

-- CreateEnum
CREATE TYPE "RecommendationReasonCode" AS ENUM ('GENERIC_FIRST', 'CONTRACT_SPONSOR', 'CONTRACT_CAMPAIGN', 'CONTRACT_ORGANIZATION', 'CONTRACT_REGIONAL', 'AVAILABILITY_SCORE', 'PRICE_COMPETITIVE', 'VET_PREFERRED');

-- CreateEnum
CREATE TYPE "VkKnowledgeLinkStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'VET_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'PUBLISHED', 'ARCHIVED', 'DEPRECATED', 'REJECTED');

-- CreateEnum
CREATE TYPE "VkKnowledgeEdgeClass" AS ENUM ('CLINICAL', 'NUTRITIONAL', 'REGULATORY', 'COMMERCIAL', 'METADATA');

-- CreateEnum
CREATE TYPE "VkKnowledgeLinkDirection" AS ENUM ('DIRECTED', 'UNDIRECTED');

-- CreateEnum
CREATE TYPE "VkKnowledgeLinkSourceSystem" AS ENUM ('FEED_GRAPH', 'MEDICINE_GRAPH', 'DISEASE_GRAPH', 'EDITORIAL', 'IMPORT', 'LEGACY_SYMPTOM');

-- CreateEnum
CREATE TYPE "VkKnowledgeNodeRefType" AS ENUM ('DISEASE', 'SYMPTOM', 'MEDICINE_GENERIC', 'MEDICINE_BRAND', 'FEED_INGREDIENT', 'FEED_FORMULA', 'NUTRIENT', 'SPECIES', 'BREED', 'VACCINE', 'CONDITION', 'RISK_FACTOR', 'OUTBREAK', 'REGION', 'KNOWLEDGE_ENTITY', 'PROTOCOL', 'EMERGENCY', 'OTHER');

-- CreateEnum
CREATE TYPE "UvkgSyncConflictStatus" AS ENUM ('OPEN', 'AUTO_RESOLVED', 'MANUAL_REQUIRED');

-- CreateEnum
CREATE TYPE "DiDiseaseStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DEPRECATED', 'MERGED');

-- CreateEnum
CREATE TYPE "DiDiseaseCategory" AS ENUM ('INFECTIOUS', 'PARASITIC', 'METABOLIC', 'NUTRITIONAL', 'TOXIC', 'TRAUMA', 'REPRODUCTIVE', 'GENETIC', 'NEOPLASTIC', 'IDIOPATHIC', 'OTHER');

-- CreateEnum
CREATE TYPE "DiNotifiableClass" AS ENUM ('NONE', 'BD_NOTIFIABLE', 'OIE_LISTED', 'ZOONOTIC');

-- CreateEnum
CREATE TYPE "DiGraphNodeKind" AS ENUM ('DISEASE', 'SYMPTOM', 'PROTOCOL', 'MEDICINE_GENERIC', 'VACCINE', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "DiGraphEdgeStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'DEPRECATED');

-- CreateEnum
CREATE TYPE "DiSymptomAliasType" AS ENUM ('COMMON', 'SCIENTIFIC', 'LEGACY');

-- CreateEnum
CREATE TYPE "DiCaseSessionState" AS ENUM ('CREATED', 'INTAKE', 'AWAITING_CLARIFICATION', 'ANALYZING', 'EMERGENCY_TRIAGE', 'COMPLETE', 'ESCALATED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "DiSafetyDecisionAction" AS ENUM ('PROCEED', 'BLOCK', 'ESCALATE', 'EMERGENCY_HANDOFF');

-- CreateEnum
CREATE TYPE "DiOutbreakSignalSource" AS ENUM ('ADMIN', 'OFFICIAL', 'SYNDROMIC', 'LEGACY');

-- CreateEnum
CREATE TYPE "DiVetReviewStatus" AS ENUM ('PENDING', 'IN_REVIEW', 'VALIDATED', 'OVERRIDDEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "DiPrevalenceBand" AS ENUM ('RARE', 'UNCOMMON', 'COMMON', 'ENDEMIC');

-- CreateEnum
CREATE TYPE "DiAnalyticsEventType" AS ENUM ('REGISTRY_VIEW', 'SYMPTOM_RESOLVE', 'DIFFERENTIAL_COMPUTE', 'CASE_CREATED', 'CASE_ANALYZE', 'SAFETY_BLOCK', 'OUTBREAK_ALERT', 'VET_REVIEW', 'CORPUS_GAP');

-- CreateEnum
CREATE TYPE "AiApiKeyStatus" AS ENUM ('PENDING_TEST', 'ACTIVE', 'ROTATED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AiApiKeyAuditAction" AS ENUM ('CREATED', 'UPDATED', 'DISABLED', 'ENABLED', 'ROTATED', 'TESTED', 'REVOKED', 'IMPORTED');

-- CreateEnum
CREATE TYPE "AiFailoverTriggerType" AS ENUM ('HTTP_5XX', 'HTTP_429', 'TIMEOUT', 'RATE_LIMIT', 'BUDGET_EXCEEDED', 'HEALTH_SCORE_LOW', 'CONTENT_POLICY', 'PROVIDER_DISABLED');

-- CreateEnum
CREATE TYPE "AiFailoverActionType" AS ENUM ('NEXT_PROVIDER', 'DOWNGRADE_MODEL', 'RULES_ONLY', 'RETRY_SAME', 'ABORT');

-- CreateEnum
CREATE TYPE "AiModelSource" AS ENUM ('BUILTIN', 'MARKETPLACE', 'EXTERNAL', 'VETERINARY', 'SELF_HOSTED', 'ADMIN', 'SYNC');

-- CreateEnum
CREATE TYPE "AiModelFamily" AS ENUM ('gpt', 'gemini', 'claude', 'deepseek', 'qwen', 'llama', 'grok');

-- CreateEnum
CREATE TYPE "AiExtensionStatus" AS ENUM ('DRAFT', 'ACTIVE', 'DEPRECATED', 'DISABLED');

-- CreateEnum
CREATE TYPE "AiSettingsCategory" AS ENUM ('ROUTING', 'BUDGET', 'SECURITY', 'GOVERNANCE', 'FEATURE_FLAGS', 'ENCRYPTION');

-- CreateEnum
CREATE TYPE "ProviderKind" AS ENUM ('DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER');

-- CreateEnum
CREATE TYPE "VaccinationUnit" AS ENUM ('ANIMAL', 'FLOCK');

-- CreateEnum
CREATE TYPE "VaccinationCatalogStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "FlockStatus" AS ENUM ('ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "VaccinationSubjectKind" AS ENUM ('ANIMAL', 'FLOCK');

-- CreateEnum
CREATE TYPE "VaccineRuleStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "VaccineRuleSex" AS ENUM ('ALL', 'MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "VaccineRulePregnancyPolicy" AS ENUM ('NO_RESTRICTION', 'DEFER', 'CONTRAINDICATED');

-- CreateEnum
CREATE TYPE "VaccineRuleLactationPolicy" AS ENUM ('NO_RESTRICTION', 'DEFER', 'CONTRAINDICATED');

-- CreateEnum
CREATE TYPE "VaccineUnknownHistoryPolicy" AS ENUM ('ALLOW_CATCH_UP', 'VET_REVIEW', 'DO_NOT_GIVE');

-- CreateEnum
CREATE TYPE "VaccinationLactationState" AS ENUM ('LACTATING', 'NOT_LACTATING');

-- CreateEnum
CREATE TYPE "VaccineCatchUpAction" AS ENUM ('START_PRIMARY', 'BOOSTER_ONLY', 'SKIP', 'VET_REVIEW');

-- CreateEnum
CREATE TYPE "VaccinationHistoryDeclaration" AS ENUM ('NONE_GIVEN', 'SOME_GIVEN', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "VaccinationRecordSource" AS ENUM ('OWNER', 'TECHNICIAN', 'VET', 'IMPORTED');

-- CreateEnum
CREATE TYPE "VaccinationVerification" AS ENUM ('UNVERIFIED', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "VaccineProductVerification" AS ENUM ('UNVERIFIED', 'VERIFIED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "VaccinationPlanStatus" AS ENUM ('DRAFT', 'AUTHORIZED', 'SUPERSEDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VaccinationPlanItemStatus" AS ENUM ('PLANNED', 'DEFERRED', 'REMOVED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "VaccineReminderKind" AS ENUM ('UPCOMING', 'DUE_TODAY', 'OVERDUE');

-- CreateEnum
CREATE TYPE "VaccineReminderStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'CANCELLED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "VaccineCoAdminState" AS ENUM ('ALLOWED_SAME_VISIT', 'ALLOWED_WITH_CONDITIONS', 'SEPARATE_VISIT_REQUIRED', 'DO_NOT_COADMINISTER', 'EVIDENCE_INSUFFICIENT');

-- CreateEnum
CREATE TYPE "ProviderServiceMode" AS ENUM ('ONLINE_CONSULTATION', 'HOME_VISIT', 'CLINIC_VISIT', 'EMERGENCY', 'FIELD_SERVICE', 'EMERGENCY_CALL', 'EMERGENCY_HOME');

-- CreateEnum
CREATE TYPE "PartnerApplicantRole" AS ENUM ('DOCTOR', 'AI_TECHNICIAN', 'HEALTH_WORKER');

-- CreateEnum
CREATE TYPE "PartnerDocumentType" AS ENUM ('NID_FRONT', 'NID_BACK', 'SELFIE', 'BVC_CERTIFICATE', 'DEGREE_CERTIFICATE', 'TRAINING_CERTIFICATE', 'AI_CERTIFICATE', 'EXPERIENCE_PROOF', 'SIGNATURE', 'STAMP_SEAL', 'ORGANIZATION_ID', 'OTHER', 'PET_EXPERIENCE_CERTIFICATE', 'PET_PRACTICE_PROOF', 'PET_CLINIC_PHOTO');

-- CreateEnum
CREATE TYPE "PartnerDocumentReviewStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "DoctorTrackKind" AS ENUM ('CATTLE_GOAT', 'POULTRY_DUCK', 'PET');

-- CreateEnum
CREATE TYPE "OfferingApproval" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "MediaKind" AS ENUM ('IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "MediaAssetStatus" AS ENUM ('UPLOADING', 'UPLOADED', 'QUEUED', 'PROCESSING', 'READY', 'FAILED', 'DELETED');

-- CreateEnum
CREATE TYPE "MediaUploadMode" AS ENUM ('SINGLE', 'MULTIPART');

-- CreateEnum
CREATE TYPE "MediaUploadStatus" AS ENUM ('INITIATED', 'UPLOADING', 'COMPLETING', 'COMPLETED', 'ABORTED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "MediaJobType" AS ENUM ('IMAGE_OPTIMIZE', 'VIDEO_HLS', 'AUDIO_OPTIMIZE');

-- CreateEnum
CREATE TYPE "MediaJobStatus" AS ENUM ('QUEUED', 'ACTIVE', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MediaVariantKind" AS ENUM ('HLS_RENDITION', 'THUMBNAIL', 'OPTIMIZED_IMAGE', 'POSTER', 'AUDIO_PLAYBACK');

-- CreateEnum
CREATE TYPE "MediaAccessLevel" AS ENUM ('VIEW', 'DOWNLOAD', 'MANAGE');

-- CreateEnum
CREATE TYPE "FeedRequirementSetStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "FeedPriceProposerKind" AS ENUM ('FARMER', 'VENDOR');

-- CreateEnum
CREATE TYPE "FeedPriceChangeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FeedPriceAuditSource" AS ENUM ('ADMIN_DIRECT', 'APPROVED_REQUEST');

-- CreateEnum
CREATE TYPE "FeedRationPlanStatus" AS ENUM ('ACTIVE', 'SUPERSEDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DewormScheduleMode" AS ENUM ('ROUTINE', 'ON_INDICATION');

-- CreateEnum
CREATE TYPE "DewormReproPolicy" AS ENUM ('NO_RESTRICTION', 'PRODUCT_CHECK', 'VET_REVIEW', 'DEFER', 'CONTRAINDICATED');

-- CreateEnum
CREATE TYPE "DewormUnknownHistoryPolicy" AS ENUM ('DUE_NOW', 'VET_REVIEW');

-- CreateEnum
CREATE TYPE "AnimalKind" AS ENUM ('LARGE', 'PET');

-- CreateEnum
CREATE TYPE "AnimalSex" AS ENUM ('MALE', 'FEMALE', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "AnimalLifeStatus" AS ENUM ('ACTIVE', 'SOLD', 'DECEASED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AnimalPhotoAngle" AS ENUM ('LEFT', 'RIGHT', 'FRONT', 'REAR', 'TOP', 'BOTTOM', 'OTHER');

-- CreateEnum
CREATE TYPE "AnimalWeightSource" AS ENUM ('TAPE', 'KNOWN', 'ESTIMATE', 'AI');

-- CreateEnum
CREATE TYPE "AnimalAnalysisStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "TelemedConsultationMode" AS ENUM ('INSTANT', 'SCHEDULED');

-- CreateEnum
CREATE TYPE "TelemedConsultationStatus" AS ENUM ('PENDING_PAYMENT', 'PAYMENT_FAILED', 'AWAITING_DOCTOR', 'DOCTOR_DECLINED', 'EXPIRED', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED_BY_PATIENT', 'CANCELLED_BY_DOCTOR', 'NO_SHOW_PATIENT', 'NO_SHOW_DOCTOR', 'DISPUTED', 'REFUND_PENDING', 'REFUNDED', 'SETTLEMENT_ELIGIBLE', 'SETTLED');

-- CreateEnum
CREATE TYPE "TelemedPaymentStatus" AS ENUM ('INITIATED', 'CAPTURED', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "TelemedCallStatus" AS ENUM ('RINGING', 'ACCEPTED', 'ACTIVE', 'ENDED', 'REJECTED', 'CANCELLED', 'MISSED', 'FAILED');

-- CreateEnum
CREATE TYPE "TelemedEarningStatus" AS ENUM ('PENDING', 'ELIGIBLE', 'PAID', 'FROZEN');

-- CreateEnum
CREATE TYPE "TelemedPayoutStatus" AS ENUM ('PLANNED', 'EXPORTED', 'PAID');

-- CreateEnum
CREATE TYPE "TelemedPayoutMethod" AS ENUM ('BANK', 'BKASH', 'NAGAD', 'ROCKET');

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('MEDICINE_COMPANY', 'SEMEN_COMPANY', 'REGULATOR', 'GOVT_AUTHORITY');

-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "OrgMemberRole" AS ENUM ('ORG_ADMIN', 'ORG_ANALYST', 'ORG_VIEWER');

-- CreateEnum
CREATE TYPE "DataGrantLevel" AS ENUM ('AGGREGATE', 'DEIDENTIFIED', 'IDENTIFIED');

-- CreateEnum
CREATE TYPE "SemenBatchStatus" AS ENUM ('PENDING_VERIFICATION', 'APPROVED', 'REJECTED', 'EXPIRED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "SemenBullStatus" AS ENUM ('PENDING_VERIFICATION', 'APPROVED', 'RETIRED', 'NTRC_RECORD');

-- CreateEnum
CREATE TYPE "SemenStockMovementType" AS ENUM ('OPENING_BALANCE', 'RECEIVED', 'RESERVED', 'RELEASED', 'USED', 'CORRECTION', 'EXPIRED_WRITEOFF', 'TRANSFER');

-- CreateEnum
CREATE TYPE "SemenStockAlertKind" AS ENUM ('TECH_LOW_STOCK', 'TECH_EXPIRY', 'COMPANY_BATCH_LOW', 'COMPANY_DEMAND_SIGNAL');

-- CreateEnum
CREATE TYPE "SemenStockAlertState" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "SemenChangeTargetType" AS ENUM ('BULL', 'BATCH', 'STOCK');

-- CreateEnum
CREATE TYPE "SemenChangeRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "lockedUntil" TIMESTAMP(3),
    "lockReason" TEXT,
    "lockedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_devices" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceKey" TEXT NOT NULL,
    "platform" TEXT,
    "pushToken" TEXT,
    "appVersion" TEXT,
    "lastActiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" "AuthChannel" NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "deviceId" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "organizationId" TEXT,
    "sidHash" TEXT,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "channel" "AuthChannel" NOT NULL DEFAULT 'MOBILE',
    "deviceId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revoked" BOOLEAN NOT NULL DEFAULT false,
    "revokedAt" TIMESTAMP(3),
    "rotatedAt" TIMESTAMP(3),
    "rotatedToId" TEXT,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "licenseNumber" TEXT NOT NULL,
    "specialization" TEXT,
    "bio" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "providerStatus" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "acceptsEmergency" BOOLEAN NOT NULL DEFAULT false,
    "acceptsOnlineConsultation" BOOLEAN NOT NULL DEFAULT false,
    "degree" TEXT,
    "displayName" TEXT,
    "experienceYears" INTEGER,
    "profilePhotoUrl" TEXT,
    "visitFeeBdt" DECIMAL(12,2),
    "emergencyFeeBdt" DECIMAL(12,2),
    "onlineFeeBdt" DECIMAL(12,2),
    "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "ratingCount" INTEGER NOT NULL DEFAULT 0,
    "speciesFocus" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "DoctorProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "certification" TEXT,
    "bio" TEXT,
    "providerStatus" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "acceptsEmergency" BOOLEAN NOT NULL DEFAULT false,
    "displayName" TEXT,
    "metadataJson" JSONB,
    "serviceFeeBdt" DECIMAL(12,2),
    "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "ratingCount" INTEGER NOT NULL DEFAULT 0,
    "adminNote" TEXT,
    "certificateNumber" TEXT,
    "correctionNote" TEXT,
    "dateOfBirth" TIMESTAMP(3),
    "district" TEXT,
    "email" TEXT,
    "experienceYears" INTEGER,
    "gender" "Gender",
    "nidNumber" TEXT,
    "phone" TEXT,
    "presentAddress" TEXT,
    "publishedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "status" "AiTechnicianStatus" NOT NULL DEFAULT 'UNDER_REVIEW',
    "trainingProvider" TEXT,
    "unionOrArea" TEXT,
    "upazila" TEXT,
    "districtId" TEXT,
    "unionId" TEXT,
    "upazilaId" TEXT,

    CONSTRAINT "AiTechnicianProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "locale" TEXT DEFAULT 'bn-BD',
    "addressJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "profilePhotoUrl" TEXT,
    "profilePhotoThumbUrl" TEXT,
    "coverPhotoUrl" TEXT,
    "coverPhotoThumbUrl" TEXT,
    "primaryVillageId" TEXT,
    "primaryVillageName" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "locationCapturedAt" TIMESTAMP(3),
    "profileCompletedAt" TIMESTAMP(3),

    CONSTRAINT "CustomerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MobileOtpChallenge" (
    "id" TEXT NOT NULL,
    "normalizedPhone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "verifyAttempts" INTEGER NOT NULL DEFAULT 0,
    "sendWindowStartedAt" TIMESTAMP(3),
    "sendsInWindow" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastOtpSentAt" TIMESTAMP(3),

    CONSTRAINT "MobileOtpChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Division" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nameBn" TEXT,
    "nameEn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "source" TEXT,

    CONSTRAINT "Division_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "District" (
    "id" TEXT NOT NULL,
    "divisionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nameBn" TEXT,
    "nameEn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "source" TEXT,

    CONSTRAINT "District_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Upazila" (
    "id" TEXT NOT NULL,
    "districtId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nameBn" TEXT,
    "nameEn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "source" TEXT,

    CONSTRAINT "Upazila_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Union" (
    "id" TEXT NOT NULL,
    "upazilaId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nameBn" TEXT,
    "nameEn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "source" TEXT,

    CONSTRAINT "Union_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Village" (
    "id" TEXT NOT NULL,
    "unionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "code" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "latitude" DECIMAL(10,7),
    "longitude" DECIMAL(10,7),
    "nameBn" TEXT,
    "nameEn" TEXT,
    "source" TEXT,

    CONSTRAINT "Village_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Area" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "parentId" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "code" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "nameBn" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "type" "AreaType" NOT NULL DEFAULT 'DIVISION',

    CONSTRAINT "Area_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorServiceArea" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "villageId" TEXT NOT NULL,
    "priority" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorServiceArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianServiceArea" (
    "id" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "villageId" TEXT NOT NULL,
    "priority" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiTechnicianServiceArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCategory" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorProfileArea" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "areaId" TEXT NOT NULL,
    "priority" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorProfileArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianProfileArea" (
    "id" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "areaId" TEXT NOT NULL,
    "priority" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiTechnicianProfileArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorProfileServiceCategory" (
    "id" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "serviceCategoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoctorProfileServiceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianProfileServiceCategory" (
    "id" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "serviceCategoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiTechnicianProfileServiceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianDivisionServiceArea" (
    "id" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "upazila" TEXT NOT NULL,
    "unionOrArea" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "districtId" TEXT,
    "unionId" TEXT,
    "upazilaId" TEXT,

    CONSTRAINT "AiTechnicianDivisionServiceArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianDocument" (
    "id" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "type" "AiTechnicianDocumentType" NOT NULL,
    "title" TEXT NOT NULL,
    "fileUrl" TEXT,
    "storageKey" TEXT,
    "mimeType" TEXT,
    "reviewStatus" "AiTechnicianDocumentReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "uploadedFileId" TEXT,

    CONSTRAINT "AiTechnicianDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadedFile" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "fileCategory" "MobileUploadPurpose" NOT NULL,
    "publicUrl" TEXT,
    "checksum" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "status" "UploadedFileStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadedFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenProvider" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameBn" TEXT,
    "description" TEXT,
    "descriptionBn" TEXT,
    "logoUploadedFileId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "verificationStatus" "SemenProviderVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenProvider_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LivestockBreed" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "nameBn" TEXT NOT NULL,
    "animalType" "AnimalType" NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LivestockBreed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenServiceTemplate" (
    "id" TEXT NOT NULL,
    "internalName" TEXT NOT NULL,
    "animalType" "AnimalType" NOT NULL,
    "semenProviderId" TEXT NOT NULL,
    "semenProductKind" "SemenProductKind" NOT NULL,
    "otherSemenLabel" TEXT,
    "shortDescription" TEXT,
    "detailedDescription" TEXT,
    "expectedBenefits" TEXT,
    "recommendedAnimalCondition" TEXT,
    "warningsContraindications" TEXT,
    "defaultBasePrice" DECIMAL(12,2) NOT NULL,
    "defaultOfferPrice" DECIMAL(12,2),
    "defaultDiscountPercent" DECIMAL(5,2),
    "tagsJson" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "approvalStatus" "SemenTemplateApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rejectedReason" TEXT,
    "pendingChangeJson" JSONB,
    "pendingChangeHash" VARCHAR(128),
    "submittedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenServiceTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenServiceTemplateBreedMix" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "breedId" TEXT NOT NULL,
    "percentage" DECIMAL(5,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenServiceTemplateBreedMix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenServiceTemplateMedia" (
    "id" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "kind" "SemenTemplateMediaKind" NOT NULL,
    "uploadedFileId" TEXT,
    "externalUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenServiceTemplateMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianService" (
    "id" TEXT NOT NULL,
    "aiTechnicianId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "animalType" "AnimalType" NOT NULL,
    "breedOrSemenType" TEXT,
    "description" TEXT,
    "basePrice" DECIMAL(12,2) NOT NULL,
    "visitFee" DECIMAL(12,2),
    "emergencyFee" DECIMAL(12,2),
    "repeatServicePolicy" TEXT,
    "followUpIncluded" BOOLEAN NOT NULL DEFAULT false,
    "status" "AiTechnicianServiceStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "semenServiceTemplateId" TEXT,
    "offerPrice" DECIMAL(12,2),
    "discountPercent" DECIMAL(5,2),
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "technicianServiceNote" TEXT,
    "semenPrice" DECIMAL(12,2),
    "aiServiceCharge" DECIMAL(12,2),

    CONSTRAINT "AiTechnicianService_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicianSemenInventory" (
    "id" TEXT NOT NULL,
    "aiTechnicianServiceId" TEXT NOT NULL,
    "currentQuantity" INTEGER NOT NULL DEFAULT 0,
    "reservedQuantity" INTEGER NOT NULL DEFAULT 0,
    "usedQuantity" INTEGER NOT NULL DEFAULT 0,
    "minStockAlert" INTEGER,
    "batchNumber" TEXT,
    "semenBatchId" TEXT,
    "expiryDate" TIMESTAMP(3),
    "sourceNote" TEXT,
    "storageNote" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TechnicianSemenInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiServiceRequest" (
    "id" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "technicianProfileId" TEXT,
    "serviceId" TEXT,
    "animalType" "AnimalType" NOT NULL,
    "breed" TEXT,
    "animalAge" TEXT,
    "lastHeatDate" TIMESTAMP(3),
    "heatSymptoms" TEXT,
    "previousAiHistory" TEXT,
    "healthIssueNote" TEXT,
    "district" TEXT NOT NULL,
    "upazila" TEXT NOT NULL,
    "unionOrArea" TEXT,
    "addressDetail" TEXT,
    "preferredTime" TEXT,
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "status" "AiServiceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "estimatedFee" DECIMAL(12,2),
    "finalFee" DECIMAL(12,2),
    "paymentStatus" "AiPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "linkedServiceRequestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "declineReason" TEXT,

    CONSTRAINT "AiServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiServiceRecord" (
    "id" TEXT NOT NULL,
    "aiServiceRequestId" TEXT NOT NULL,
    "technicianProfileId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "serviceDate" TIMESTAMP(3) NOT NULL,
    "animalType" "AnimalType" NOT NULL,
    "breedOrSemenType" TEXT,
    "semenBatch" TEXT,
    "semenProviderId" TEXT,
    "semenBatchId" TEXT,
    "semenBullId" TEXT,
    "strawId" TEXT,
    "strawCount" INTEGER,
    "heatObservation" TEXT,
    "inseminationTime" TIMESTAMP(3),
    "serviceNote" TEXT,
    "nextFollowUpDate" TIMESTAMP(3),
    "pregnancyCheckDate" TIMESTAMP(3),
    "totalFee" DECIMAL(12,2),
    "paymentStatus" "AiPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiServiceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianReview" (
    "id" TEXT NOT NULL,
    "aiServiceRequestId" TEXT NOT NULL,
    "technicianProfileId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "visibility" "AiTechnicianReviewVisibility" NOT NULL DEFAULT 'VISIBLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTechnicianReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTechnicianComplaint" (
    "id" TEXT NOT NULL,
    "aiServiceRequestId" TEXT,
    "technicianProfileId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "AiTechnicianComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiTechnicianComplaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FatteningBatch" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goalType" "FatteningBatchGoalType" NOT NULL DEFAULT 'NORMAL',
    "goal" TEXT,
    "startDate" DATE,
    "targetDate" DATE,
    "status" "FatteningBatchStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FatteningBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BatchFeedPlan" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "mode" "BatchFeedPlanMode" NOT NULL DEFAULT 'FATTENING',
    "dailyAmountKg" DECIMAL(10,3),
    "dailyCostBdt" DECIMAL(12,2),
    "feedType" "FeedType",
    "unit" "FeedUnit" DEFAULT 'KG',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BatchFeedPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WeightRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "weightKg" DECIMAL(10,3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "recordedOn" DATE NOT NULL,
    "method" "WeightRecordMethod" NOT NULL DEFAULT 'SCALE',
    "note" TEXT,
    "photoUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeightRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FatteningBatchAnimal" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "FatteningBatchAnimal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FatteningBatchRoi" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "purchaseCostBdt" DECIMAL(12,2),
    "projectedSaleBdt" DECIMAL(12,2),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FatteningBatchRoi_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequest" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "areaId" TEXT,
    "serviceCategoryId" TEXT NOT NULL,
    "assignedDoctorId" TEXT,
    "status" "ServiceRequestStatus" NOT NULL DEFAULT 'PENDING',
    "urgency" TEXT,
    "symptoms" TEXT,
    "preferredWindow" TEXT,
    "locationNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "assignedAiTechnicianId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "emergencyNotes" TEXT,
    "isEmergency" BOOLEAN NOT NULL DEFAULT false,
    "requestType" "ServiceRequestType" NOT NULL DEFAULT 'DOCTOR_HOME_VISIT',
    "scheduledEnd" TIMESTAMP(3),
    "scheduledStart" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "villageId" TEXT,
    "description" TEXT,
    "cancelReason" TEXT,
    "adminNote" TEXT,
    "leadId" TEXT,
    "priority" "RequestPriority" NOT NULL DEFAULT 'NORMAL',
    "offeringId" TEXT,
    "offeringTitle" TEXT,
    "offeringPriceBdt" DECIMAL(12,2),
    "deliveryMode" TEXT,
    "parentRequestId" TEXT,
    "species" TEXT,
    "paymentMode" TEXT,
    "totalFeeBdt" DECIMAL(12,2),
    "prepaidBdt" DECIMAL(12,2),
    "confirmDeadlineAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "serviceLat" DOUBLE PRECISION,
    "serviceLng" DOUBLE PRECISION,
    "completionOtpHash" TEXT,
    "completionOtpExpiresAt" TIMESTAMP(3),
    "completionOtpAttempts" INTEGER NOT NULL DEFAULT 0,
    "completionMethod" TEXT,
    "customerWaivedAt" TIMESTAMP(3),
    "providerClaimedDoneAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "ServiceRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatmentRecord" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "doctorId" TEXT,
    "animalId" TEXT,
    "chiefComplaint" TEXT,
    "diagnosis" TEXT,
    "procedures" TEXT,
    "followUpNotes" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "aiTechnicianId" TEXT,
    "followUpDate" TIMESTAMP(3),
    "symptoms" TEXT,
    "treatmentNotes" TEXT,
    "status" "TreatmentCaseStatus" NOT NULL DEFAULT 'DRAFT',

    CONSTRAINT "TreatmentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatmentWorkflow" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "status" "TreatmentWorkflowStatus" NOT NULL DEFAULT 'ASSIGNED',
    "treatmentCaseId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentWorkflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatmentConsultation" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "observations" TEXT,
    "diagnosisSummary" TEXT,
    "attachmentRefs" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentConsultation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatmentFollowup" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "doctorId" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "reminderNote" TEXT,
    "status" "TreatmentFollowupStatus" NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentFollowup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TreatmentNote" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "workflowId" TEXT NOT NULL,
    "authorDoctorId" TEXT NOT NULL,
    "noteType" "TreatmentNoteType" NOT NULL,
    "content" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TreatmentNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAssistantSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "caseId" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'bn',
    "status" "AiAssistantStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiAssistantSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAssistantMessage" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "role" "AiMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "locale" TEXT,
    "inputJson" JSONB,
    "outputJson" JSONB,
    "refused" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiAssistantMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAssistantMemory" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT,
    "userId" TEXT NOT NULL,
    "kind" "AiMemoryKind" NOT NULL,
    "key" TEXT NOT NULL,
    "valueJson" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiAssistantMemory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTriageRecord" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT,
    "userId" TEXT NOT NULL,
    "caseId" TEXT,
    "riskBucket" "AiRiskBucket" NOT NULL,
    "urgencyLevel" INTEGER NOT NULL,
    "recommendation" TEXT NOT NULL,
    "escalationRequired" BOOLEAN NOT NULL DEFAULT false,
    "symptomsJson" JSONB,
    "mediaMetadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiTriageRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiEscalationRecord" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT,
    "userId" TEXT NOT NULL,
    "caseId" TEXT,
    "reason" "AiEscalationReason" NOT NULL,
    "status" "AiEscalationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "handoffNote" TEXT,
    "flaggedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiEscalationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSafetyAuditLog" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "detailJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiSafetyAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiGovernanceState" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "llmDisabled" BOOLEAN NOT NULL DEFAULT false,
    "version" BIGINT NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,
    "updatedByRole" TEXT,
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'startup_sync',

    CONSTRAINT "AiGovernanceState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiGovernanceStateHistory" (
    "id" TEXT NOT NULL,
    "stateId" TEXT NOT NULL DEFAULT 'global',
    "llmDisabled" BOOLEAN NOT NULL,
    "previousLlmDisabled" BOOLEAN NOT NULL,
    "version" BIGINT NOT NULL,
    "changeKind" TEXT NOT NULL DEFAULT 'global',
    "scopeType" TEXT,
    "scopeId" TEXT,
    "disabled" BOOLEAN,
    "previousDisabled" BOOLEAN,
    "actorId" TEXT,
    "actorRole" TEXT,
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "requestId" TEXT,
    "correlationId" TEXT,
    "rollbackOfId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiGovernanceStateHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiGovernanceScope" (
    "scopeType" TEXT NOT NULL,
    "scopeId" TEXT NOT NULL,
    "disabled" BOOLEAN NOT NULL DEFAULT false,
    "version" BIGINT NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedByUserId" TEXT,
    "updatedByRole" TEXT,
    "reason" TEXT,
    "source" TEXT NOT NULL DEFAULT 'startup_sync',

    CONSTRAINT "AiGovernanceScope_pkey" PRIMARY KEY ("scopeType","scopeId")
);

-- CreateTable
CREATE TABLE "VoiceSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "aiSessionId" TEXT,
    "caseId" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'bn',
    "bandwidthMode" "VoiceBandwidthMode" NOT NULL DEFAULT 'FULL',
    "status" "VoiceSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "interruptedAt" TIMESTAMP(3),
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VoiceSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceTranscript" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "normalizedText" TEXT NOT NULL,
    "rawHint" TEXT,
    "confidence" DOUBLE PRECISION NOT NULL,
    "sttMode" "VoiceSttMode" NOT NULL,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT NOT NULL DEFAULT 'bn',
    "durationMs" INTEGER,
    "audioSizeBytes" INTEGER,
    "codec" TEXT,
    "retainAudio" BOOLEAN NOT NULL DEFAULT false,
    "retrySuggested" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceTranscript_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceNavigationEvent" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "utterance" TEXT NOT NULL,
    "aliasMatched" TEXT,
    "action" TEXT NOT NULL,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceNavigationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfflineSyncSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT,
    "connectivityMode" "OfflineConnectivityMode" NOT NULL DEFAULT 'ONLINE',
    "manualOverride" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncAt" TIMESTAMP(3),
    "lastClientSnapshotAt" TIMESTAMP(3),
    "pendingCount" INTEGER NOT NULL DEFAULT 0,
    "deadCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfflineSyncSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfflineSyncItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sessionId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "entityType" "OfflineSyncEntityType" NOT NULL,
    "operation" "OfflineSyncOperation" NOT NULL DEFAULT 'UPSERT',
    "payloadHash" TEXT NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "conflictStrategy" "OfflineConflictStrategy" NOT NULL,
    "status" "OfflineSyncItemStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "lastError" TEXT,
    "lastAttemptAt" TIMESTAMP(3),
    "nextRetryAt" TIMESTAMP(3),
    "clientSequence" INTEGER NOT NULL,
    "batchId" TEXT,
    "serverEntityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfflineSyncItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfflineLeadDraft" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "syncItemId" TEXT,
    "clientLeadId" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "concern" TEXT,
    "animalType" TEXT,
    "villageId" TEXT,
    "mediaMetadataJson" JSONB,
    "status" "OfflineLeadQueueStatus" NOT NULL DEFAULT 'QUEUED',
    "serverLeadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfflineLeadDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfflineConflictRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "syncItemId" TEXT NOT NULL,
    "entityType" "OfflineSyncEntityType" NOT NULL,
    "entityId" TEXT,
    "resolution" "OfflineConflictStrategy" NOT NULL,
    "serverVersion" TEXT,
    "clientVersion" TEXT,
    "mergePayloadJson" JSONB,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfflineConflictRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceRequestTimelineEvent" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "eventType" "ServiceRequestEventType" NOT NULL,
    "actorUserId" TEXT,
    "actorRole" "UserRole",
    "note" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceRequestTimelineEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "name" TEXT,
    "source" "LeadSource" NOT NULL DEFAULT 'OTHER',
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "priority" "LeadPriority" NOT NULL DEFAULT 'MEDIUM',
    "assignedAdminId" TEXT,
    "animalType" TEXT,
    "concern" TEXT,
    "notes" TEXT,
    "villageId" TEXT,
    "convertedUserId" TEXT,
    "serviceRequestId" TEXT,
    "convertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadActivity" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "activityType" "LeadActivityType" NOT NULL,
    "description" TEXT NOT NULL,
    "performedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Prescription" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "doctorId" TEXT,
    "animalId" TEXT,
    "status" "PrescriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "instructions" TEXT,
    "validUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "aiTechnicianId" TEXT,

    CONSTRAINT "Prescription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrescriptionItem" (
    "id" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "medicineName" TEXT NOT NULL,
    "dosage" TEXT,
    "duration" TEXT,
    "instruction" TEXT,
    "quantity" DECIMAL(12,3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrescriptionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingRecord" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "doctorId" TEXT,
    "customerId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BDT',
    "subtotal" DECIMAL(14,2),
    "tax" DECIMAL(14,2),
    "total" DECIMAL(14,2),
    "issuedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "aiTechnicianId" TEXT,
    "discountAmount" DECIMAL(14,2),
    "medicineCost" DECIMAL(14,2),
    "platformCommission" DECIMAL(14,2),
    "providerPayout" DECIMAL(14,2),
    "serviceFee" DECIMAL(14,2),
    "totalCollected" DECIMAL(14,2),
    "travelCost" DECIMAL(14,2),
    "treatmentCaseId" TEXT,
    "status" "BillingStatus" NOT NULL DEFAULT 'DRAFT',
    "paymentMethod" "PaymentMethod",
    "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'UNPAID',

    CONSTRAINT "BillingRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRecord" (
    "id" TEXT NOT NULL,
    "billingRecordId" TEXT,
    "serviceRequestId" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "method" "PaymentMethod" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BDT',
    "externalId" TEXT,
    "paidAt" TIMESTAMP(3),
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Review" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "doctorId" TEXT,
    "aiTechnicianId" TEXT,
    "serviceRequestId" TEXT,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Review_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentCategory" (
    "id" TEXT NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentPost" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "summary" TEXT,
    "coverImageUrl" TEXT,
    "categoryId" TEXT NOT NULL,
    "approvalStatus" "ContentApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "rejectionReason" TEXT,
    "publishedAt" TIMESTAMP(3),
    "isPublished" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ContentPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Complaint" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "doctorId" TEXT,
    "aiTechnicianId" TEXT,
    "adminAssigneeId" TEXT,
    "serviceRequestId" TEXT,
    "billingRecordId" TEXT,
    "status" "ComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "resolutionNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Complaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "type" "NotificationType" NOT NULL DEFAULT 'SYSTEM',

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationSettings" (
    "userId" TEXT NOT NULL,
    "pushEnabled" BOOLEAN NOT NULL DEFAULT true,
    "marketingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "treatmentReminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "vaccineReminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "orderServiceEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "MobileUserSettings" (
    "userId" TEXT NOT NULL,
    "theme" "MobileThemePreference" NOT NULL DEFAULT 'SYSTEM',
    "locale" TEXT DEFAULT 'bn-BD',
    "privacyAcceptedVersion" TEXT,
    "privacyAcceptedAt" TIMESTAMP(3),
    "termsAcceptedVersion" TEXT,
    "termsAcceptedAt" TIMESTAMP(3),
    "aiAcceptedVersion" TEXT,
    "aiAcceptedAt" TIMESTAMP(3),
    "vetAcceptedVersion" TEXT,
    "vetAcceptedAt" TIMESTAMP(3),
    "emergencyAcceptedVersion" TEXT,
    "emergencyAcceptedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MobileUserSettings_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "LegalConsentEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "consentType" "LegalConsentType" NOT NULL,
    "version" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'MOBILE',
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LegalConsentEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceInstance" (
    "id" TEXT NOT NULL,
    "semenServiceTemplateId" TEXT NOT NULL,
    "aiTechnicianProfileId" TEXT NOT NULL,
    "status" "ServiceInstanceStatus" NOT NULL DEFAULT 'DRAFT',
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "payloadJson" JSONB NOT NULL DEFAULT '{}',
    "lockedSnapshotJson" JSONB,
    "validationResultJson" JSONB,
    "duplicateOfId" TEXT,
    "payloadFingerprint" TEXT,
    "correctionNote" TEXT,
    "adminInternalNote" TEXT,
    "submittedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "lastReviewedById" TEXT,
    "publishedAiTechnicianServiceId" TEXT,
    "deploymentBranch" TEXT DEFAULT 'main',
    "tenantId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceInstance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceInstanceMedia" (
    "id" TEXT NOT NULL,
    "serviceInstanceId" TEXT NOT NULL,
    "kind" "ServiceInstanceMediaKind" NOT NULL,
    "uploadedFileId" TEXT,
    "externalUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "moderationStatus" "ServiceInstanceMediaModerationStatus" NOT NULL DEFAULT 'PENDING',
    "moderationNote" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceInstanceMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceInstanceStatusLog" (
    "id" TEXT NOT NULL,
    "serviceInstanceId" TEXT NOT NULL,
    "fromStatus" "ServiceInstanceStatus",
    "toStatus" "ServiceInstanceStatus" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "reason" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceInstanceStatusLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceInstanceReview" (
    "id" TEXT NOT NULL,
    "serviceInstanceId" TEXT NOT NULL,
    "reviewerUserId" TEXT NOT NULL,
    "decision" "ServiceInstanceReviewDecision" NOT NULL,
    "body" TEXT NOT NULL,
    "visibility" "ServiceInstanceReviewVisibility" NOT NULL DEFAULT 'WORKER_VISIBLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceInstanceReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceInstancePublishLog" (
    "id" TEXT NOT NULL,
    "serviceInstanceId" TEXT NOT NULL,
    "action" "ServiceInstancePublishAction" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "previousPublishedServiceId" TEXT,
    "newPublishedServiceId" TEXT,
    "payloadSnapshotJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceInstancePublishLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceInstanceAuditEvent" (
    "id" TEXT NOT NULL,
    "serviceInstanceId" TEXT NOT NULL,
    "action" "ServiceInstanceAuditAction" NOT NULL,
    "actorUserId" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "detailsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceInstanceAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthAuditEvent" (
    "id" TEXT NOT NULL,
    "action" "AuthAuditAction" NOT NULL,
    "userId" TEXT,
    "role" "UserRole",
    "channel" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalDocument" (
    "id" TEXT NOT NULL,
    "documentKey" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT,
    "contentMarkdown" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "publicUrl" TEXT,
    "effectiveAt" TIMESTAMP(3) NOT NULL,
    "requiresReaccept" BOOLEAN NOT NULL DEFAULT false,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "tenantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LegalDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LegalAcceptanceEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "legalDocumentId" TEXT NOT NULL,
    "documentKey" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "appSurface" TEXT NOT NULL,
    "appVersion" TEXT,
    "method" "LegalAcceptanceMethod" NOT NULL DEFAULT 'EXPLICIT_BUTTON',
    "metadataJson" JSONB,

    CONSTRAINT "LegalAcceptanceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "valueJson" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MilkRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "farmRef" TEXT,
    "recordedDate" DATE NOT NULL,
    "session" "MilkSession" NOT NULL,
    "quantityLiters" DECIMAL(10,3) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MilkRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedCatalog" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "category" "FeedCategory" NOT NULL,
    "defaultUnit" "FeedUnit" NOT NULL,
    "approxPriceBdt" DECIMAL(12,2),
    "nutritionJson" JSONB,
    "availabilityScore" INTEGER,
    "isSeeded" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedCatalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT,
    "animalId" TEXT,
    "batchId" TEXT,
    "batchName" TEXT,
    "fatteningBatchId" TEXT,
    "inventoryItemId" TEXT,
    "inventoryTransactionId" TEXT,
    "deductStock" BOOLEAN NOT NULL DEFAULT false,
    "feedType" "FeedType" NOT NULL,
    "amount" DECIMAL(10,3) NOT NULL,
    "unit" "FeedUnit" NOT NULL,
    "costBdt" DECIMAL(12,2),
    "recordedDate" DATE NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryItem" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "inventoryType" "InventoryType" NOT NULL,
    "displayName" TEXT NOT NULL,
    "feedCatalogId" TEXT,
    "feedType" "FeedType",
    "feedUnit" "FeedUnit",
    "medicineUnit" "MedicineUnit",
    "lowStockThreshold" DECIMAL(10,3),
    "allowNegativeStock" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryBalance" (
    "id" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "quantityOnHand" DECIMAL(12,3) NOT NULL,
    "quantityReserved" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InventoryBalance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryTransaction" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "inventoryItemId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "inventoryType" "InventoryType" NOT NULL,
    "transactionType" "InventoryTransactionType" NOT NULL,
    "quantityDelta" DECIMAL(12,3) NOT NULL,
    "unitSnapshot" TEXT NOT NULL,
    "sourceType" "InventoryTransactionSourceType" NOT NULL,
    "sourceId" TEXT,
    "idempotencyKey" TEXT,
    "reason" TEXT,
    "authorizedBy" TEXT,
    "voidsTransactionId" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InventoryAuditLog" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "inventoryItemId" TEXT,
    "action" TEXT NOT NULL,
    "payload" JSONB,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InventoryAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinanceRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "type" "FinanceType" NOT NULL,
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "recordedDate" DATE NOT NULL,
    "category" "ExpenseCategory",
    "source" "IncomeSource",
    "farmRef" TEXT,
    "fatteningBatchId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthEvent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "farmRef" TEXT,
    "eventType" "HealthEventType" NOT NULL,
    "title" TEXT NOT NULL,
    "symptoms" TEXT,
    "diagnosis" TEXT,
    "diseaseName" TEXT,
    "treatmentRefId" TEXT,
    "vaccineRefId" TEXT,
    "notes" TEXT,
    "recordedDate" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HealthEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "farmRef" TEXT,
    "vaccineName" TEXT NOT NULL,
    "vaccineType" TEXT,
    "scheduledDate" DATE NOT NULL,
    "administeredDate" DATE,
    "nextDueDate" DATE,
    "status" "VaccineStatus" NOT NULL DEFAULT 'SCHEDULED',
    "batchNumber" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmTreatment" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "farmRef" TEXT,
    "title" TEXT NOT NULL,
    "diagnosis" TEXT,
    "prescription" TEXT,
    "medicinesJson" JSONB,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "status" "FarmTreatmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmTreatment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicket" (
    "id" TEXT NOT NULL,
    "customerId" TEXT,
    "category" "SupportTicketCategory" NOT NULL,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "priority" "SupportTicketPriority" NOT NULL DEFAULT 'MEDIUM',
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "requesterUserId" TEXT,
    "requesterType" "SupportRequesterType" NOT NULL DEFAULT 'FARMER',
    "organizationId" TEXT,
    "assigneeId" TEXT,
    "escalatedToRole" VARCHAR(24),
    "escalatedAt" TIMESTAMP(3),
    "resolution" TEXT,
    "firstResponseAt" TIMESTAMP(3),
    "slaDueAt" TIMESTAMP(3),

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicketNote" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicketNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicketMessage" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "authorType" "SupportMessageAuthorType" NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicketMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicketAttachment" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "messageId" TEXT,
    "uploadedFileId" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "downloadUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SupportTicketAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedItem" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "category" "FeedCategory" NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "defaultUnit" "FeedUnit" NOT NULL,
    "approxPriceBdt" DECIMAL(12,2),
    "moistureType" "FeedMoistureType" NOT NULL DEFAULT 'DRY',
    "isSeasonal" BOOLEAN NOT NULL DEFAULT false,
    "seasonNotesBn" TEXT,
    "seasonNotesEn" TEXT,
    "restrictionJson" JSONB,
    "suitabilityJson" JSONB,
    "isSeeded" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedNutrition" (
    "id" TEXT NOT NULL,
    "feedItemId" TEXT NOT NULL,
    "cpPercent" DECIMAL(6,2),
    "tdnPercent" DECIMAL(6,2),
    "cfPercent" DECIMAL(6,2),
    "eePercent" DECIMAL(6,2),
    "caPercent" DECIMAL(6,2),
    "pPercent" DECIMAL(6,2),
    "dmPercent" DECIMAL(6,2),
    "source" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedNutrition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedInventory" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "deploymentBranch" TEXT,
    "feedItemId" TEXT,
    "displayName" TEXT NOT NULL,
    "unit" "FeedUnit" NOT NULL DEFAULT 'KG',
    "quantityOnHand" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "lowStockThreshold" DECIMAL(12,3),
    "defaultBagWeightKg" DECIMAL(10,3),
    "allowNegativeStock" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "deletedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedPurchase" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "feedInventoryId" TEXT NOT NULL,
    "feedItemId" TEXT,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit" "FeedUnit" NOT NULL,
    "unitCostBdt" DECIMAL(12,2),
    "totalCostBdt" DECIMAL(12,2),
    "supplierName" TEXT,
    "supplierPhone" TEXT,
    "purchasedAt" DATE NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedPurchase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedConsumption" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "animalId" TEXT,
    "feedInventoryId" TEXT,
    "feedItemId" TEXT,
    "amount" DECIMAL(12,3) NOT NULL,
    "unit" "FeedUnit" NOT NULL,
    "costBdt" DECIMAL(12,2),
    "deductStock" BOOLEAN NOT NULL DEFAULT false,
    "recordedDate" DATE NOT NULL,
    "notes" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedConsumption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedVendor" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameBn" TEXT,
    "phone" TEXT,
    "districtId" TEXT,
    "address" TEXT,
    "verificationStatus" "FeedVendorVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedVendor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedVendorProduct" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "feedItemId" TEXT,
    "displayName" TEXT NOT NULL,
    "unit" "FeedUnit" NOT NULL,
    "unitWeightKg" DECIMAL(10,3),
    "priceBdt" DECIMAL(12,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedVendorProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedRecommendationLog" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "planDate" DATE NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "itemsJson" JSONB NOT NULL,
    "totalsJson" JSONB NOT NULL,
    "warningsJson" JSONB,
    "accepted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedRecommendationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LivestockExpense" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "farmRef" TEXT,
    "category" "ExpenseCategory" NOT NULL,
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "recordedDate" DATE NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LivestockExpense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedAnalyticsCache" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "metricsJson" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedAnalyticsCache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LivestockAuditLog" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "action" "LivestockAuditAction" NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "actorUserId" TEXT,
    "payload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LivestockAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeEntry" (
    "id" TEXT NOT NULL,
    "contentType" "AiKnowledgeContentType" NOT NULL,
    "slug" TEXT NOT NULL,
    "audience" "AiKnowledgeAudience" NOT NULL DEFAULT 'FARMER',
    "titleBn" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "bodyBn" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL,
    "species" "LivestockSpecies"[],
    "status" "AiKnowledgeStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "publishedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "reviewedById" TEXT,
    "approvedByVetId" TEXT,
    "metadataJson" JSONB,
    "searchText" TEXT,
    "sourceId" TEXT,
    "importRunId" TEXT,
    "chunkPolicyId" VARCHAR(64),
    "evidenceLevel" "AiKnowledgeEvidenceLevel",
    "provisionalEvidenceLevel" "AiKnowledgeEvidenceLevel",
    "confidenceScore" DOUBLE PRECISION,
    "provisionalConfidenceScore" DOUBLE PRECISION,
    "clinicalRiskTier" "AiKnowledgeClinicalRiskTier" NOT NULL DEFAULT 'LOW',
    "embeddingStatus" "AiKnowledgeEmbeddingStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeSourceLicense" (
    "id" TEXT NOT NULL,
    "licenseType" "AiKnowledgeLicenseType" NOT NULL,
    "allowsAiExtraction" BOOLEAN NOT NULL DEFAULT true,
    "allowsFarmerDistribution" BOOLEAN NOT NULL DEFAULT true,
    "allowsVerbatimQuote" BOOLEAN NOT NULL DEFAULT false,
    "expiryDate" TIMESTAMP(3),
    "attributionTemplateBn" TEXT,
    "attributionTemplateEn" TEXT,
    "rightsNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeSourceLicense_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeSource" (
    "id" TEXT NOT NULL,
    "sourceKey" VARCHAR(128) NOT NULL,
    "sourceClass" "AiKnowledgeSourceClass" NOT NULL,
    "sourceType" "AiKnowledgeCatalogSourceType" NOT NULL,
    "titleBn" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "publisher" TEXT,
    "publishYear" INTEGER,
    "edition" TEXT,
    "jurisdiction" VARCHAR(16) NOT NULL DEFAULT 'BD',
    "trustTier" INTEGER NOT NULL DEFAULT 2,
    "defaultEvidenceLevel" "AiKnowledgeEvidenceLevel" NOT NULL DEFAULT 'L2',
    "allowedDomains" "AiKnowledgeContentType"[],
    "licenseId" TEXT,
    "refreshPolicyDays" INTEGER,
    "status" "AiKnowledgeSourceStatus" NOT NULL DEFAULT 'ACTIVE',
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeSourceDocument" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "documentVersion" VARCHAR(64) NOT NULL,
    "mediaType" "AiKnowledgeDocumentMediaType" NOT NULL,
    "storageUri" VARCHAR(512) NOT NULL,
    "checksumSha256" VARCHAR(64) NOT NULL,
    "pageCount" INTEGER,
    "languagePrimary" VARCHAR(8) NOT NULL DEFAULT 'bn',
    "parseProfileId" VARCHAR(64),
    "rightsNote" TEXT,
    "supersedesDocumentId" TEXT,
    "ingestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeSourceDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeImportRun" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "documentId" TEXT,
    "adapterId" VARCHAR(64) NOT NULL,
    "profileKey" VARCHAR(64),
    "pipelineVersion" VARCHAR(16) NOT NULL DEFAULT '6b2.0',
    "mode" VARCHAR(32) NOT NULL DEFAULT 'LIVE',
    "pipelineStage" "AiKnowledgeImportPipelineStage" NOT NULL DEFAULT 'QUEUED',
    "status" "AiKnowledgeImportRunStatus" NOT NULL DEFAULT 'RUNNING',
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "triggeredById" TEXT,
    "statsJson" JSONB,
    "validationSummaryJson" JSONB,
    "errorSummary" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AiKnowledgeImportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeImportJob" (
    "id" TEXT NOT NULL,
    "importRunId" TEXT NOT NULL,
    "jobStage" "AiKnowledgeImportJobStage" NOT NULL,
    "status" "AiKnowledgeImportJobStatus" NOT NULL DEFAULT 'QUEUED',
    "payloadJson" JSONB NOT NULL,
    "resultJson" JSONB,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "lastError" TEXT,
    "scheduledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeValidationItem" (
    "id" TEXT NOT NULL,
    "importRunId" TEXT NOT NULL,
    "extractIndex" INTEGER NOT NULL,
    "payloadJson" JSONB NOT NULL,
    "status" "AiKnowledgeValidationItemStatus" NOT NULL DEFAULT 'PENDING',
    "failureCodes" TEXT[],
    "waivedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeValidationItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeQuarantineRecord" (
    "id" TEXT NOT NULL,
    "importRunId" TEXT NOT NULL,
    "extractIndex" INTEGER,
    "reasonCode" VARCHAR(64) NOT NULL,
    "message" TEXT,
    "rawSnapshotJson" JSONB,
    "resolution" VARCHAR(32),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiKnowledgeQuarantineRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeChunk" (
    "id" TEXT NOT NULL,
    "knowledgeEntryId" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "chunkPolicyId" VARCHAR(64) NOT NULL,
    "stage" "AiKnowledgeChunkStage" NOT NULL DEFAULT 'STAGING',
    "contentBn" TEXT NOT NULL,
    "contentEn" TEXT NOT NULL,
    "tokenEstimate" INTEGER NOT NULL DEFAULT 0,
    "headingPath" VARCHAR(256),
    "citationJson" JSONB,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeEmbeddingChunk" (
    "id" TEXT NOT NULL,
    "knowledgeEntryId" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "entryVersion" INTEGER NOT NULL,
    "providerKey" VARCHAR(32) NOT NULL,
    "modelKey" VARCHAR(128) NOT NULL,
    "dimensions" INTEGER NOT NULL,
    "vectorJson" JSONB NOT NULL,
    "metadataSidecarJson" JSONB,
    "embeddingTextHash" VARCHAR(64) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "embeddedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeEmbeddingChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeReview" (
    "id" TEXT NOT NULL,
    "knowledgeEntryId" TEXT NOT NULL,
    "stage" "AiKnowledgeReviewStage" NOT NULL,
    "decision" "AiKnowledgeReviewDecision",
    "reviewerId" TEXT,
    "comments" TEXT,
    "checklistJson" JSONB,
    "queueSource" VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
    "importRunId" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiKnowledgeReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiKnowledgeApproval" (
    "id" TEXT NOT NULL,
    "knowledgeEntryId" TEXT NOT NULL,
    "approverVetId" TEXT NOT NULL,
    "vetLicenseNo" VARCHAR(64),
    "signOffHash" VARCHAR(128),
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "notes" TEXT,

    CONSTRAINT "AiKnowledgeApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeEntity" (
    "id" TEXT NOT NULL,
    "domain" "VkKnowledgeDomain" NOT NULL,
    "entityType" VARCHAR(64) NOT NULL,
    "slug" VARCHAR(128) NOT NULL,
    "currentPublishedVersionId" TEXT,
    "currentDraftVersionId" TEXT,
    "legacyEntryId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VkKnowledgeEntity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeVersion" (
    "id" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "supersedesVersionId" TEXT,
    "status" "VkVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "titleBn" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "summaryBn" TEXT,
    "summaryEn" TEXT,
    "bodyBn" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL,
    "species" "LivestockSpecies"[],
    "audience" "AiKnowledgeAudience" NOT NULL DEFAULT 'FARMER',
    "regionScope" VARCHAR(16) NOT NULL DEFAULT 'BD',
    "structuredJson" JSONB,
    "keywordsBn" TEXT[],
    "keywordsEn" TEXT[],
    "colloquialBn" TEXT[],
    "searchText" TEXT,
    "chunkPolicyId" VARCHAR(64),
    "clinicalRiskTier" "AiKnowledgeClinicalRiskTier" NOT NULL DEFAULT 'LOW',
    "embeddingStatus" "AiKnowledgeEmbeddingStatus" NOT NULL DEFAULT 'NOT_APPLICABLE',
    "changeSummary" TEXT,
    "changedFields" TEXT[],
    "diffJson" JSONB,
    "aiGeneratedDraft" BOOLEAN NOT NULL DEFAULT false,
    "importRunId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "deprecatedAt" TIMESTAMP(3),
    "deprecationReason" TEXT,
    "createdById" TEXT,
    "publishedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VkKnowledgeVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeCitation" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "chunkId" TEXT,
    "sourceId" TEXT NOT NULL,
    "documentId" TEXT,
    "pageRef" VARCHAR(64),
    "sectionRef" VARCHAR(128),
    "tableRef" VARCHAR(64),
    "rowRef" VARCHAR(64),
    "spanRefsJson" JSONB,
    "contributionWeight" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "quotedFrom" BOOLEAN NOT NULL DEFAULT false,
    "inlineCitationKey" VARCHAR(128) NOT NULL,
    "humanCitationBn" TEXT,
    "humanCitationEn" TEXT,
    "accessedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VkKnowledgeCitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeChunk" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "chunkIndex" INTEGER NOT NULL,
    "chunkPolicyId" VARCHAR(64) NOT NULL,
    "stage" "AiKnowledgeChunkStage" NOT NULL DEFAULT 'STAGING',
    "contentBn" TEXT NOT NULL,
    "contentEn" TEXT NOT NULL,
    "tokenEstimate" INTEGER NOT NULL DEFAULT 0,
    "headingPath" VARCHAR(256),
    "structuredOverlay" JSONB,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VkKnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeEvidence" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "evidenceLevel" "AiKnowledgeEvidenceLevel" NOT NULL,
    "assessmentMethod" "VkEvidenceAssessmentMethod" NOT NULL,
    "rationaleBn" TEXT,
    "rationaleEn" TEXT,
    "assessorId" TEXT,
    "provisional" BOOLEAN NOT NULL DEFAULT true,
    "supersedesEvidenceId" TEXT,
    "assessedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VkKnowledgeEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeConfidence" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "formulaVersion" VARCHAR(16) NOT NULL DEFAULT 'v2',
    "componentsJson" JSONB NOT NULL,
    "provisional" BOOLEAN NOT NULL DEFAULT true,
    "computedBy" "VkConfidenceComputedBy" NOT NULL,
    "meetsProfileGatesJson" JSONB,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VkKnowledgeConfidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeReview" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "stage" "VkReviewStage" NOT NULL,
    "decision" "AiKnowledgeReviewDecision",
    "reviewerId" TEXT,
    "checklistJson" JSONB,
    "comments" TEXT,
    "queueSource" VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
    "importRunId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VkKnowledgeReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeApproval" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "approverVetId" TEXT NOT NULL,
    "vetLicenseNo" VARCHAR(64),
    "approvalScope" TEXT[],
    "signOffHash" VARCHAR(128),
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "dualApprovalRequired" BOOLEAN NOT NULL DEFAULT false,
    "coApproverVetId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VkKnowledgeApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeAuditEvent" (
    "id" TEXT NOT NULL,
    "entityId" TEXT,
    "versionId" TEXT,
    "eventType" VARCHAR(64) NOT NULL,
    "actorId" TEXT,
    "actorRole" VARCHAR(32),
    "detailJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VkKnowledgeAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkKnowledgeChangeRequest" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "stage" "VkReviewStage" NOT NULL,
    "requestedById" TEXT NOT NULL,
    "summaryBn" TEXT,
    "summaryEn" TEXT,
    "severity" "VkChangeRequestSeverity" NOT NULL DEFAULT 'MINOR',
    "status" "VkChangeRequestStatus" NOT NULL DEFAULT 'OPEN',
    "checklistJson" JSONB NOT NULL,
    "dueAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VkKnowledgeChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VkGovernanceConflict" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "conflictType" "VkGovernanceConflictType" NOT NULL,
    "status" "VkGovernanceConflictStatus" NOT NULL DEFAULT 'OPEN',
    "openedById" TEXT NOT NULL,
    "assignedToId" TEXT,
    "detailJson" JSONB,
    "resolutionJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VkGovernanceConflict_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_feed_ingredients" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "ingredientCode" VARCHAR(64) NOT NULL,
    "localNamesBn" TEXT[],
    "localNamesEn" TEXT[],
    "dmPercent" DECIMAL(6,2) NOT NULL,
    "cpPercent" DECIMAL(6,2),
    "tdnPercent" DECIMAL(6,2),
    "ndfPercent" DECIMAL(6,2),
    "adfPercent" DECIMAL(6,2),
    "meValueMjPerKg" DECIMAL(8,3),
    "caPercent" DECIMAL(6,3),
    "pPercent" DECIMAL(6,3),
    "cfPercent" DECIMAL(6,2),
    "eePercent" DECIMAL(6,2),
    "ashPercent" DECIMAL(6,2),
    "bdAvailability" "BdFeedAvailability" NOT NULL DEFAULT 'WIDELY_AVAILABLE',
    "seasonalityJson" JSONB,
    "avgPriceBdtPerKg" DECIMAL(10,2),
    "priceVolatility" "FeedPriceVolatility" NOT NULL DEFAULT 'MODERATE',
    "lastPriceUpdateAt" TIMESTAMP(3),
    "speciesRestrictions" "LivestockSpecies"[],
    "antinutrientJson" JSONB,
    "maxInclusionJson" JSONB,
    "feedItemId" TEXT,
    "sourceAttributionsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vk_feed_ingredients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_nutrient_requirements" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "species" "LivestockSpecies" NOT NULL,
    "breedCategory" "BreedCategory",
    "productionStage" "ProductionStage" NOT NULL,
    "weightRangeMinKg" DECIMAL(8,2),
    "weightRangeMaxKg" DECIMAL(8,2),
    "dmIntakeKgPerDay" DECIMAL(6,2),
    "dmIntakePercentBw" DECIMAL(5,2),
    "cpPercentMin" DECIMAL(6,2),
    "cpPercentMax" DECIMAL(6,2),
    "tdnPercentMin" DECIMAL(6,2),
    "meMinMjPerKg" DECIMAL(6,2),
    "ndfPercentMax" DECIMAL(6,2),
    "caPercentMin" DECIMAL(6,3),
    "pPercentMin" DECIMAL(6,3),
    "milkYieldLiters" DECIMAL(6,2),
    "adgKg" DECIMAL(6,3),
    "sourceNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vk_nutrient_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_toxic_feed_alerts" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "substance" VARCHAR(128) NOT NULL,
    "commonNamesBn" TEXT[],
    "commonNamesEn" TEXT[],
    "speciesAffected" "LivestockSpecies"[],
    "toxicThreshold" VARCHAR(128) NOT NULL,
    "lethalThreshold" VARCHAR(128),
    "clinicalSignsBn" TEXT[],
    "clinicalSignsEn" TEXT[],
    "onsetTime" VARCHAR(64),
    "immediateActionBn" TEXT NOT NULL,
    "immediateActionEn" TEXT NOT NULL,
    "vetRequired" BOOLEAN NOT NULL DEFAULT true,
    "relatedIngredientCodes" TEXT[],
    "sourceAttributionsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vk_toxic_feed_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_ration_templates" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "templateCode" VARCHAR(64) NOT NULL,
    "templateNameBn" TEXT NOT NULL,
    "templateNameEn" TEXT NOT NULL,
    "species" "LivestockSpecies" NOT NULL,
    "productionStage" "ProductionStage" NOT NULL,
    "targetProduction" VARCHAR(128),
    "ingredientsJson" JSONB NOT NULL,
    "concentrateRatio" DECIMAL(5,2),
    "roughageRatio" DECIMAL(5,2),
    "calculatedCpPercent" DECIMAL(6,2),
    "calculatedTdnPercent" DECIMAL(6,2),
    "calculatedMeMjPerKg" DECIMAL(6,2),
    "estimatedCostBdtPerKg" DECIMAL(10,2),
    "suitabilityNotesBn" TEXT,
    "suitabilityNotesEn" TEXT,
    "sourceAttributionsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vk_ration_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_seasonal_feed_calendars" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "month" INTEGER NOT NULL,
    "regionCode" VARCHAR(16) NOT NULL DEFAULT 'BD',
    "availableIngredientCodes" TEXT[],
    "peakIngredientCodes" TEXT[],
    "scarcityIngredientCodes" TEXT[],
    "priceIndexJson" JSONB,
    "guidelinesBn" TEXT,
    "guidelinesEn" TEXT,
    "sourceAttributionsJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vk_seasonal_feed_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feed_formulation_requests" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "species" "LivestockSpecies" NOT NULL,
    "productionStage" "ProductionStage" NOT NULL,
    "breedCategory" "BreedCategory",
    "weightKg" DECIMAL(8,2),
    "targetOutput" VARCHAR(128),
    "availableIngredients" TEXT[],
    "budgetBdtPerDay" DECIMAL(10,2),
    "excludeIngredients" TEXT[],
    "formulationJson" JSONB,
    "totalCostBdtPerDay" DECIMAL(10,2),
    "nutritionalMatchScore" DECIMAL(5,2),
    "packId" TEXT,
    "citationsJson" JSONB,
    "confidenceScore" DECIMAL(5,4),
    "status" "FormulationStatus" NOT NULL DEFAULT 'PENDING',
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feed_formulation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_feed_advisor_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "sessionId" TEXT,
    "species" "LivestockSpecies" NOT NULL,
    "productionStage" "ProductionStage",
    "breedCategory" "BreedCategory",
    "animalId" TEXT,
    "breedSlug" VARCHAR(64),
    "state" "FeedAdvisorSessionState" NOT NULL DEFAULT 'CREATED',
    "locale" VARCHAR(8) NOT NULL DEFAULT 'bn',
    "contextJson" JSONB,
    "queryHistory" JSONB,
    "ingredientCodesQueried" TEXT[],
    "confidenceScore" DECIMAL(5,4),
    "packId" TEXT,
    "toxicAlertTriggered" BOOLEAN NOT NULL DEFAULT false,
    "escalationIds" TEXT[],
    "formRequestId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_feed_advisor_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_feed_knowledge_graph_edges" (
    "id" TEXT NOT NULL,
    "edgeType" VARCHAR(64) NOT NULL,
    "fromEntitySlug" VARCHAR(128) NOT NULL,
    "toEntitySlug" VARCHAR(128) NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "labelBn" TEXT,
    "labelEn" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vk_feed_knowledge_graph_edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vet_companies" (
    "id" TEXT NOT NULL,
    "companyCode" VARCHAR(32) NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "shortNameEn" VARCHAR(64),
    "licenseNumber" VARCHAR(64),
    "status" "VetCompanyStatus" NOT NULL DEFAULT 'ACTIVE',
    "contactEmail" VARCHAR(256),
    "contactPhone" VARCHAR(32),
    "websiteUrl" VARCHAR(512),
    "headOfficeAddress" TEXT,
    "regionCoverageJson" JSONB,
    "logoUrl" VARCHAR(512),
    "isVerified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vet_companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_generics" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "genericCode" VARCHAR(64) NOT NULL,
    "genericNameEn" TEXT NOT NULL,
    "genericNameBn" TEXT NOT NULL,
    "drugClass" VARCHAR(128),
    "antimicrobialClass" VARCHAR(64),
    "therapeuticCategory" VARCHAR(128),
    "species" "LivestockSpecies"[],
    "indicationsJson" JSONB,
    "contraindicationsJson" JSONB,
    "prescriptionRequired" BOOLEAN NOT NULL DEFAULT true,
    "bannedSubstance" BOOLEAN NOT NULL DEFAULT false,
    "controlledSubstance" BOOLEAN NOT NULL DEFAULT false,
    "defaultWithdrawalMeatDays" INTEGER,
    "defaultWithdrawalMilkDays" INTEGER,
    "knowledgeEntryId" TEXT,
    "sourceAttributionsJson" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "medicine_generics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_brands" (
    "id" TEXT NOT NULL,
    "brandCode" VARCHAR(64) NOT NULL,
    "brandNameEn" TEXT NOT NULL,
    "brandNameBn" TEXT NOT NULL,
    "genericId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "strengthValue" DECIMAL(10,4),
    "strengthUnit" VARCHAR(32),
    "form" "MedicineForm" NOT NULL DEFAULT 'OTHER',
    "packSizeValue" DECIMAL(10,2),
    "packSizeUnit" VARCHAR(32),
    "mrpBdt" DECIMAL(12,2),
    "wholesaleBdt" DECIMAL(12,2),
    "bdAvailability" "BdFeedAvailability" NOT NULL DEFAULT 'WIDELY_AVAILABLE',
    "regionAvailabilityJson" JSONB,
    "registrationNumber" VARCHAR(64),
    "registrationExpiry" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "discontinuedAt" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "verification" "VaccineProductVerification" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "submittedByUserId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "vetReviewedByUserId" TEXT,
    "vetReviewedAt" TIMESTAMP(3),
    "vetReviewHash" VARCHAR(64),
    "verificationRejectionReason" TEXT,

    CONSTRAINT "medicine_brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_contracts" (
    "id" TEXT NOT NULL,
    "contractCode" VARCHAR(64) NOT NULL,
    "contractType" "MedicineContractType" NOT NULL,
    "status" "MedicineContractStatus" NOT NULL DEFAULT 'DRAFT',
    "sponsorCompanyId" TEXT,
    "organizationId" VARCHAR(64),
    "campaignId" VARCHAR(64),
    "regionScope" TEXT[],
    "titleEn" TEXT NOT NULL,
    "titleBn" TEXT,
    "description" TEXT,
    "priorityScore" INTEGER NOT NULL DEFAULT 100,
    "sponsorWeight" DECIMAL(5,2) NOT NULL DEFAULT 1.0,
    "campaignWeight" DECIMAL(5,2) NOT NULL DEFAULT 1.0,
    "regionWeight" DECIMAL(5,2) NOT NULL DEFAULT 1.0,
    "organizationWeight" DECIMAL(5,2) NOT NULL DEFAULT 1.0,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveUntil" TIMESTAMP(3),
    "rulesJson" JSONB,
    "exclusionsJson" JSONB,
    "budgetBdt" DECIMAL(14,2),
    "spentBdt" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "medicine_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_contract_brands" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "boostScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "exclusiveInContract" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "medicine_contract_brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_contract_audits" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "eventType" VARCHAR(64) NOT NULL,
    "actorId" TEXT,
    "previousStateJson" JSONB,
    "newStateJson" JSONB,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "medicine_contract_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_recommendation_logs" (
    "id" TEXT NOT NULL,
    "sessionId" VARCHAR(64),
    "userId" TEXT,
    "customerId" TEXT,
    "organizationId" VARCHAR(64),
    "genericId" TEXT NOT NULL,
    "query" TEXT,
    "species" "LivestockSpecies",
    "region" VARCHAR(64),
    "rankedBrandsJson" JSONB NOT NULL,
    "winningBrandId" TEXT,
    "contractFactorsJson" JSONB,
    "sponsorFactorsJson" JSONB,
    "reasonCodesJson" JSONB NOT NULL,
    "totalScore" DECIMAL(8,4) NOT NULL,
    "confidence" DECIMAL(5,4) NOT NULL,
    "impressedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "clickedAt" TIMESTAMP(3),
    "selectedAt" TIMESTAMP(3),

    CONSTRAINT "medicine_recommendation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_medicine_knowledge_graph_edges" (
    "id" TEXT NOT NULL,
    "edgeType" VARCHAR(64) NOT NULL,
    "fromEntitySlug" VARCHAR(128) NOT NULL,
    "toEntitySlug" VARCHAR(128) NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "labelBn" TEXT,
    "labelEn" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vk_medicine_knowledge_graph_edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_knowledge_links" (
    "id" TEXT NOT NULL,
    "linkKey" VARCHAR(128) NOT NULL,
    "edgeType" VARCHAR(64) NOT NULL,
    "edgeClass" "VkKnowledgeEdgeClass" NOT NULL DEFAULT 'CLINICAL',
    "fromEntityId" TEXT,
    "fromRefType" "VkKnowledgeNodeRefType" NOT NULL,
    "fromRefId" VARCHAR(128) NOT NULL,
    "toEntityId" TEXT,
    "toRefType" "VkKnowledgeNodeRefType" NOT NULL,
    "toRefId" VARCHAR(128) NOT NULL,
    "direction" "VkKnowledgeLinkDirection" NOT NULL DEFAULT 'DIRECTED',
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "lineOrder" INTEGER,
    "species" "LivestockSpecies"[],
    "regionScope" TEXT[] DEFAULT ARRAY['BD']::TEXT[],
    "evidenceLevel" VARCHAR(8) NOT NULL DEFAULT 'L2',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "clinicalRiskTier" "AiKnowledgeClinicalRiskTier" NOT NULL DEFAULT 'LOW',
    "status" "VkKnowledgeLinkStatus" NOT NULL DEFAULT 'DRAFT',
    "vkVersionId" TEXT,
    "sourceEdgeId" VARCHAR(64),
    "sourceSystem" "VkKnowledgeLinkSourceSystem" NOT NULL,
    "labelBn" TEXT,
    "labelEn" TEXT,
    "metadataJson" JSONB,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "createdById" TEXT,
    "updatedById" TEXT,
    "publishedAt" TIMESTAMP(3),
    "deprecatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vk_knowledge_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_knowledge_links_staging" (
    "id" TEXT NOT NULL,
    "linkKey" VARCHAR(128) NOT NULL,
    "edgeType" VARCHAR(64) NOT NULL,
    "edgeClass" "VkKnowledgeEdgeClass" NOT NULL DEFAULT 'CLINICAL',
    "fromEntityId" TEXT,
    "fromRefType" "VkKnowledgeNodeRefType" NOT NULL,
    "fromRefId" VARCHAR(128) NOT NULL,
    "toEntityId" TEXT,
    "toRefType" "VkKnowledgeNodeRefType" NOT NULL,
    "toRefId" VARCHAR(128) NOT NULL,
    "direction" "VkKnowledgeLinkDirection" NOT NULL DEFAULT 'DIRECTED',
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "lineOrder" INTEGER,
    "species" "LivestockSpecies"[],
    "regionScope" TEXT[] DEFAULT ARRAY['BD']::TEXT[],
    "evidenceLevel" VARCHAR(8) NOT NULL DEFAULT 'L2',
    "confidenceScore" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "clinicalRiskTier" "AiKnowledgeClinicalRiskTier" NOT NULL DEFAULT 'LOW',
    "status" "VkKnowledgeLinkStatus" NOT NULL DEFAULT 'DRAFT',
    "vkVersionId" TEXT,
    "sourceEdgeId" VARCHAR(64),
    "sourceSystem" "VkKnowledgeLinkSourceSystem" NOT NULL,
    "labelBn" TEXT,
    "labelEn" TEXT,
    "metadataJson" JSONB,
    "rebuildBatchId" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vk_knowledge_links_staging_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_knowledge_link_reviews" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "stage" "VkReviewStage" NOT NULL,
    "outcome" VARCHAR(32) NOT NULL,
    "notes" TEXT,
    "reviewerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vk_knowledge_link_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_knowledge_link_approvals" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "vetId" TEXT,
    "signOffHash" VARCHAR(128),
    "validUntil" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vk_knowledge_link_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vk_knowledge_link_audit_events" (
    "id" TEXT NOT NULL,
    "linkId" TEXT,
    "eventType" VARCHAR(64) NOT NULL,
    "actorId" TEXT,
    "detailJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vk_knowledge_link_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uvkg_sync_conflicts" (
    "id" TEXT NOT NULL,
    "linkKey" VARCHAR(128) NOT NULL,
    "sourceSystem" "VkKnowledgeLinkSourceSystem" NOT NULL,
    "sourceEdgeId" VARCHAR(64),
    "conflictType" VARCHAR(64) NOT NULL,
    "legacySnapshot" JSONB NOT NULL,
    "uvkgSnapshot" JSONB,
    "status" "UvkgSyncConflictStatus" NOT NULL DEFAULT 'OPEN',
    "resolutionNotes" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "uvkg_sync_conflicts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSymptomNode" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "species" "LivestockSpecies"[],
    "bodySystem" TEXT NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "redFlag" BOOLEAN NOT NULL DEFAULT false,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "parentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSymptomNode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSymptomDiseaseLink" (
    "symptomNodeId" TEXT NOT NULL,
    "knowledgeEntryId" TEXT NOT NULL,
    "edgeWeight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,

    CONSTRAINT "AiSymptomDiseaseLink_pkey" PRIMARY KEY ("symptomNodeId","knowledgeEntryId")
);

-- CreateTable
CREATE TABLE "AiSymptomCheckSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "customerId" TEXT,
    "animalId" TEXT,
    "species" "LivestockSpecies" NOT NULL,
    "symptomsJson" JSONB NOT NULL,
    "symptomCodes" TEXT[],
    "confidence" DOUBLE PRECISION NOT NULL,
    "redFlagsJson" JSONB NOT NULL,
    "differentialsJson" JSONB NOT NULL,
    "triageBucket" "AiRiskBucket" NOT NULL,
    "urgencyLevel" INTEGER NOT NULL,
    "aiSessionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiSymptomCheckSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SmartRecommendation" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT,
    "animalId" TEXT,
    "type" "SmartRecommendationType" NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 2,
    "titleBn" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "explanationBn" TEXT NOT NULL,
    "explanationEn" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL DEFAULT 'smart-v1',
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "dueDate" DATE,
    "status" "SmartRecommendationStatus" NOT NULL DEFAULT 'PENDING',
    "deepLink" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormingRecord" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "productName" TEXT,
    "administeredDate" DATE NOT NULL,
    "nextDueDate" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormingRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmRiskSnapshot" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmRef" TEXT NOT NULL,
    "herdHealthScore" INTEGER NOT NULL,
    "farmRiskScore" INTEGER NOT NULL,
    "mortalityRiskAvg" DOUBLE PRECISION,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "factorsJson" JSONB NOT NULL,

    CONSTRAINT "FarmRiskSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegionalOutbreakSignal" (
    "id" TEXT NOT NULL,
    "diseaseSlug" TEXT NOT NULL,
    "divisionId" TEXT,
    "districtId" TEXT,
    "riskIndex" INTEGER NOT NULL,
    "effectiveDate" DATE NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'admin',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RegionalOutbreakSignal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_disease_registry" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "slug" VARCHAR(128) NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "category" "DiDiseaseCategory" NOT NULL,
    "notifiableClass" "DiNotifiableClass" NOT NULL DEFAULT 'NONE',
    "zoonoticRisk" BOOLEAN NOT NULL DEFAULT false,
    "status" "DiDiseaseStatus" NOT NULL DEFAULT 'DRAFT',
    "vkEntityId" TEXT,
    "legacyKnowledgeEntryId" TEXT,
    "defaultEvidenceLevel" VARCHAR(8) NOT NULL DEFAULT 'L2',
    "clinicalRiskTier" "AiKnowledgeClinicalRiskTier" NOT NULL DEFAULT 'LOW',
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "di_disease_registry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_disease_aliases" (
    "id" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "locale" VARCHAR(8) NOT NULL,
    "alias" VARCHAR(256) NOT NULL,
    "aliasType" "DiSymptomAliasType" NOT NULL DEFAULT 'COMMON',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_disease_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_disease_species_matrix" (
    "id" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "species" "LivestockSpecies" NOT NULL,
    "prevalenceBand" "DiPrevalenceBand" NOT NULL DEFAULT 'COMMON',
    "endemicBd" BOOLEAN NOT NULL DEFAULT true,
    "ageMinMonths" INTEGER,
    "ageMaxMonths" INTEGER,

    CONSTRAINT "di_disease_species_matrix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_disease_version_pointer" (
    "id" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "vkPublishedVersionId" VARCHAR(64) NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "di_disease_version_pointer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_graph_nodes" (
    "id" TEXT NOT NULL,
    "nodeKind" "DiGraphNodeKind" NOT NULL,
    "refId" VARCHAR(128) NOT NULL,
    "labelBn" TEXT,
    "labelEn" TEXT,
    "registryId" TEXT,
    "legacySymptomNodeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_graph_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_graph_edges" (
    "id" TEXT NOT NULL,
    "fromNodeId" TEXT NOT NULL,
    "toNodeId" TEXT NOT NULL,
    "edgeType" VARCHAR(64) NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "species" "LivestockSpecies"[],
    "evidenceLevel" VARCHAR(8) NOT NULL DEFAULT 'L2',
    "status" "DiGraphEdgeStatus" NOT NULL DEFAULT 'DRAFT',
    "vkVersionId" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "di_graph_edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_graph_edge_evidence" (
    "id" TEXT NOT NULL,
    "edgeId" TEXT NOT NULL,
    "sourceId" VARCHAR(64),
    "spanLocator" VARCHAR(128),
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_graph_edge_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_symptom_taxonomy" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "species" "LivestockSpecies"[],
    "bodySystem" TEXT NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "redFlag" BOOLEAN NOT NULL DEFAULT false,
    "weight" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "parentCode" TEXT,
    "legacyNodeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "di_symptom_taxonomy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_symptom_colloquial" (
    "id" TEXT NOT NULL,
    "symptomCode" TEXT NOT NULL,
    "locale" VARCHAR(8) NOT NULL,
    "phrase" VARCHAR(256) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_symptom_colloquial_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_differential_runs" (
    "id" TEXT NOT NULL,
    "caseId" TEXT,
    "inputsHash" VARCHAR(64) NOT NULL,
    "modelVersion" VARCHAR(32) NOT NULL DEFAULT 'die-v1',
    "outputJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_differential_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_differential_candidates" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "registryId" TEXT,
    "slug" VARCHAR(128) NOT NULL,
    "rank" INTEGER NOT NULL,
    "score" DECIMAL(8,4) NOT NULL,
    "reasonCodesJson" JSONB NOT NULL,
    "citationsJson" JSONB NOT NULL,

    CONSTRAINT "di_differential_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_species_profiles" (
    "id" TEXT NOT NULL,
    "species" "LivestockSpecies" NOT NULL,
    "profileJson" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "di_species_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_prevalence_table" (
    "id" TEXT NOT NULL,
    "registryId" TEXT NOT NULL,
    "species" "LivestockSpecies" NOT NULL,
    "divisionId" VARCHAR(32),
    "season" VARCHAR(16),
    "prevalenceBand" "DiPrevalenceBand" NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),

    CONSTRAINT "di_prevalence_table_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_outbreak_signals" (
    "id" TEXT NOT NULL,
    "registryId" TEXT,
    "diseaseSlug" VARCHAR(128) NOT NULL,
    "divisionId" VARCHAR(32),
    "districtId" VARCHAR(32),
    "riskIndex" INTEGER NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.8,
    "effectiveDate" DATE NOT NULL,
    "source" "DiOutbreakSignalSource" NOT NULL DEFAULT 'ADMIN',
    "sourceAttributionId" VARCHAR(64),
    "notes" TEXT,
    "legacyRegionalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_outbreak_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_outbreak_aggregates" (
    "id" TEXT NOT NULL,
    "diseaseSlug" VARCHAR(128) NOT NULL,
    "registryId" VARCHAR(64),
    "divisionId" VARCHAR(32),
    "districtId" VARCHAR(32),
    "aggregateDate" DATE NOT NULL,
    "avgRiskIndex" INTEGER NOT NULL,
    "signalCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_outbreak_aggregates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_outbreak_subscriptions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "customerId" TEXT,
    "species" "LivestockSpecies"[],
    "divisionId" VARCHAR(32),
    "channelsJson" JSONB NOT NULL DEFAULT '[]',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_outbreak_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_outbreak_alert_logs" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "signalId" TEXT,
    "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "channel" VARCHAR(32) NOT NULL,
    "metadataJson" JSONB,

    CONSTRAINT "di_outbreak_alert_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_safety_policies" (
    "id" TEXT NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "rulesJson" JSONB NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedByVetId" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_safety_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_safety_evaluation_logs" (
    "id" TEXT NOT NULL,
    "caseId" TEXT,
    "policyVersion" VARCHAR(32) NOT NULL,
    "action" "DiSafetyDecisionAction" NOT NULL,
    "reasonCodesJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_safety_evaluation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_case_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "customerId" TEXT,
    "animalId" TEXT,
    "species" "LivestockSpecies" NOT NULL,
    "locale" VARCHAR(8) NOT NULL DEFAULT 'bn',
    "state" "DiCaseSessionState" NOT NULL DEFAULT 'CREATED',
    "sessionId" TEXT,
    "symptomsJson" JSONB,
    "contextJson" JSONB,
    "legacyMemoryKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "di_case_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_case_turns" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "turnIndex" INTEGER NOT NULL,
    "retrievalPackId" VARCHAR(64),
    "routingJson" JSONB,
    "inputJson" JSONB,
    "outputJson" JSONB,
    "safetyAction" "DiSafetyDecisionAction",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_case_turns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_case_escalations" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "reasonCode" VARCHAR(64) NOT NULL,
    "urgencyTier" VARCHAR(32),
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_case_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_analytics_events" (
    "id" TEXT NOT NULL,
    "eventType" "DiAnalyticsEventType" NOT NULL,
    "caseId" TEXT,
    "registryId" TEXT,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_analytics_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_analytics_daily" (
    "id" TEXT NOT NULL,
    "metricDate" DATE NOT NULL,
    "dimensionKey" VARCHAR(128) NOT NULL,
    "countsJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_analytics_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_corpus_gap_tickets" (
    "id" TEXT NOT NULL,
    "queryText" TEXT NOT NULL,
    "locale" VARCHAR(8) NOT NULL,
    "species" "LivestockSpecies",
    "status" VARCHAR(32) NOT NULL DEFAULT 'OPEN',
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "di_corpus_gap_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_vet_case_reviews" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "vetId" VARCHAR(64) NOT NULL,
    "status" "DiVetReviewStatus" NOT NULL DEFAULT 'PENDING',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "di_vet_case_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_vet_differential_overrides" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "registryId" VARCHAR(64),
    "slug" VARCHAR(128) NOT NULL,
    "rank" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_vet_differential_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_vet_sign_offs" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "attestation" TEXT NOT NULL,
    "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_vet_sign_offs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "di_vet_gap_tickets" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT,
    "caseId" TEXT,
    "description" TEXT NOT NULL,
    "status" VARCHAR(32) NOT NULL DEFAULT 'OPEN',
    "vkChangeRequestId" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "di_vet_gap_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageRecord" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "customerId" TEXT,
    "organizationId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "clinicId" VARCHAR(64),
    "doctorId" VARCHAR(64),
    "feature" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(10,6),
    "billable" BOOLEAN NOT NULL DEFAULT false,
    "rateVersion" VARCHAR(32),
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "errorCode" VARCHAR(64),
    "isFallback" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsageRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageDailyRollup" (
    "id" TEXT NOT NULL,
    "bucketDate" DATE NOT NULL,
    "feature" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "billableTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "billableCostUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latencyMsSum" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsageDailyRollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageUserDailyRollup" (
    "id" TEXT NOT NULL,
    "bucketDate" DATE NOT NULL,
    "userId" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "billableTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "billableCostUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsageUserDailyRollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageCustomerDailyRollup" (
    "id" TEXT NOT NULL,
    "bucketDate" DATE NOT NULL,
    "customerId" TEXT NOT NULL,
    "feature" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "billableTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "billableCostUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsageCustomerDailyRollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageMonthlyRollup" (
    "id" TEXT NOT NULL,
    "bucketMonth" DATE NOT NULL,
    "dimensionType" VARCHAR(32) NOT NULL,
    "dimensionId" VARCHAR(64),
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "requestCount" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(12,6) NOT NULL DEFAULT 0,
    "latencyMsSum" INTEGER NOT NULL DEFAULT 0,
    "timeoutCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiUsageMonthlyRollup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiProviderHealthSnapshot" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "reachable" BOOLEAN NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "errorCode" VARCHAR(64),
    "probedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiProviderHealthSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiUsageAlert" (
    "id" TEXT NOT NULL,
    "alertType" VARCHAR(64) NOT NULL,
    "severity" VARCHAR(16) NOT NULL DEFAULT 'warning',
    "message" TEXT NOT NULL,
    "metadataJson" JSONB,
    "acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsageAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_analytics_scopes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scopeLevel" VARCHAR(16) NOT NULL,
    "organizationId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_analytics_scopes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_analytics_reconciliation_runs" (
    "id" TEXT NOT NULL,
    "runType" VARCHAR(32) NOT NULL,
    "bucketKey" VARCHAR(32) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "logCount" INTEGER NOT NULL DEFAULT 0,
    "rollupsUpserted" INTEGER NOT NULL DEFAULT 0,
    "driftUsd" DECIMAL(12,6),
    "driftRequests" INTEGER,
    "durationMs" INTEGER NOT NULL,
    "errorMessage" TEXT,
    "metadataJson" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ai_analytics_reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiPromptTemplate" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "systemBn" TEXT NOT NULL,
    "systemEn" TEXT NOT NULL,
    "userTemplateBn" TEXT,
    "userTemplateEn" TEXT,
    "status" "AiPromptStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiPromptTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiSmartAlert" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "priority" "AiAlertPriority" NOT NULL DEFAULT 'MEDIUM',
    "titleBn" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "bodyBn" TEXT NOT NULL,
    "bodyEn" TEXT NOT NULL,
    "deepLink" TEXT,
    "status" "AiAlertStatus" NOT NULL DEFAULT 'PENDING',
    "scheduledAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "metadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiSmartAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiFollowUpSuggestion" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "customerId" TEXT,
    "animalId" TEXT,
    "sessionId" TEXT,
    "triageId" TEXT,
    "titleBn" TEXT NOT NULL,
    "titleEn" TEXT NOT NULL,
    "actionBn" TEXT NOT NULL,
    "actionEn" TEXT NOT NULL,
    "dueDate" DATE,
    "deepLink" TEXT,
    "dismissed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiFollowUpSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_providers" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "providerKey" VARCHAR(32) NOT NULL,
    "displayName" TEXT NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "adapterType" VARCHAR(32) NOT NULL DEFAULT 'openai_compatible',
    "baseUrl" TEXT,
    "capabilitiesJson" JSONB NOT NULL DEFAULT '[]',
    "configJson" JSONB,
    "healthScore" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "lastHealthCheckAt" TIMESTAMP(3),
    "lastConnectionTestAt" TIMESTAMP(3),
    "lastConnectionTestOk" BOOLEAN,
    "costTier" VARCHAR(16) NOT NULL DEFAULT 'standard',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_providers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_models" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "providerId" TEXT NOT NULL,
    "modelKey" VARCHAR(128) NOT NULL,
    "displayName" TEXT NOT NULL,
    "modelFamily" "AiModelFamily",
    "modelType" VARCHAR(32) NOT NULL DEFAULT 'chat',
    "contextWindow" INTEGER,
    "maxInputTokens" INTEGER,
    "maxOutputTokens" INTEGER,
    "contextWindowSource" VARCHAR(32) NOT NULL DEFAULT 'ADVERTISED',
    "inputCostPerToken" DECIMAL(16,12) NOT NULL DEFAULT 0,
    "outputCostPerToken" DECIMAL(16,12) NOT NULL DEFAULT 0,
    "cachedInputCostPerToken" DECIMAL(16,12),
    "batchInputCostPerToken" DECIMAL(16,12),
    "batchOutputCostPerToken" DECIMAL(16,12),
    "currency" VARCHAR(8) NOT NULL DEFAULT 'USD',
    "rateVersion" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "source" "AiModelSource" NOT NULL DEFAULT 'BUILTIN',
    "externalModelId" VARCHAR(256),
    "modelCategory" VARCHAR(64) NOT NULL DEFAULT 'general_chat',
    "extensionId" TEXT,
    "capabilitiesJson" JSONB NOT NULL DEFAULT '[]',
    "metadataJson" JSONB,
    "deprecatedAt" TIMESTAMP(3),
    "retiredAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_model_rate_history" (
    "id" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "rateVersion" INTEGER NOT NULL,
    "inputCostPerToken" DECIMAL(16,12) NOT NULL,
    "outputCostPerToken" DECIMAL(16,12) NOT NULL,
    "cachedInputCostPerToken" DECIMAL(16,12),
    "batchInputCostPerToken" DECIMAL(16,12),
    "batchOutputCostPerToken" DECIMAL(16,12),
    "currency" VARCHAR(8) NOT NULL DEFAULT 'USD',
    "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMP(3),
    "changedByUserId" TEXT,
    "changeReason" VARCHAR(500),
    "source" VARCHAR(32) NOT NULL DEFAULT 'admin',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_model_rate_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_api_keys" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "providerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "AiApiKeyStatus" NOT NULL DEFAULT 'PENDING_TEST',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "encryptedSecret" TEXT NOT NULL,
    "encryptionKeyId" VARCHAR(64) NOT NULL DEFAULT 'env:v1',
    "encryptionAlgorithm" VARCHAR(32) NOT NULL DEFAULT 'aes-256-gcm',
    "secretHint" VARCHAR(16),
    "expiresAt" TIMESTAMP(3),
    "rotatedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "metadataJson" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_routes" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "routeKey" VARCHAR(64) NOT NULL,
    "name" TEXT NOT NULL,
    "taskType" VARCHAR(64) NOT NULL,
    "description" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "conditionsJson" JSONB,
    "primaryProviderId" TEXT,
    "primaryModelId" TEXT,
    "providerChainJson" JSONB NOT NULL DEFAULT '[]',
    "maxRetries" INTEGER NOT NULL DEFAULT 2,
    "timeoutMs" INTEGER NOT NULL DEFAULT 30000,
    "asyncRequired" BOOLEAN NOT NULL DEFAULT false,
    "maxCostUsd" DECIMAL(10,6),
    "fallbackToRules" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_prompts" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "promptKey" VARCHAR(64) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "taskType" VARCHAR(64),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "systemBn" TEXT NOT NULL,
    "systemEn" TEXT NOT NULL,
    "userTemplateBn" TEXT,
    "userTemplateEn" TEXT,
    "status" "AiPromptStatus" NOT NULL DEFAULT 'DRAFT',
    "trafficPercent" INTEGER NOT NULL DEFAULT 100,
    "parentVersionId" TEXT,
    "variablesSchemaJson" JSONB,
    "testCasesJson" JSONB,
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "metadataJson" JSONB,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_usage_logs" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "organizationId" VARCHAR(64),
    "userId" TEXT,
    "customerId" TEXT,
    "providerId" TEXT,
    "modelId" TEXT,
    "routeId" TEXT,
    "promptId" TEXT,
    "failoverRuleId" TEXT,
    "taskType" VARCHAR(64) NOT NULL,
    "feature" VARCHAR(64),
    "providerKey" VARCHAR(32) NOT NULL,
    "modelKey" VARCHAR(128) NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DECIMAL(10,6),
    "billable" BOOLEAN NOT NULL DEFAULT false,
    "rateVersion" VARCHAR(32),
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "success" BOOLEAN NOT NULL DEFAULT true,
    "errorCode" VARCHAR(64),
    "isFallback" BOOLEAN NOT NULL DEFAULT false,
    "fromProviderKey" VARCHAR(32),
    "requestId" VARCHAR(64),
    "correlationId" VARCHAR(64),
    "sessionId" VARCHAR(64),
    "metadataJson" JSONB,
    "retrievalMetadataJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_failover_rules" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "routeId" TEXT,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "triggerType" "AiFailoverTriggerType" NOT NULL,
    "triggerConfigJson" JSONB,
    "fromProviderId" TEXT,
    "toProviderId" TEXT,
    "fromModelId" TEXT,
    "toModelId" TEXT,
    "action" "AiFailoverActionType" NOT NULL,
    "actionConfigJson" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_failover_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_settings" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL,
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "settingsKey" VARCHAR(64) NOT NULL,
    "category" "AiSettingsCategory" NOT NULL DEFAULT 'ROUTING',
    "settingsJson" JSONB NOT NULL DEFAULT '{}',
    "encryptedSettings" TEXT,
    "encryptionKeyId" VARCHAR(64),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_api_key_audit_logs" (
    "id" TEXT NOT NULL,
    "apiKeyId" TEXT NOT NULL,
    "providerKey" VARCHAR(32) NOT NULL,
    "action" "AiApiKeyAuditAction" NOT NULL,
    "actorUserId" TEXT,
    "actorRole" VARCHAR(32),
    "reason" TEXT,
    "metadataJson" JSONB,
    "ipAddress" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_api_key_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_marketplace_extensions" (
    "id" TEXT NOT NULL,
    "scopeKey" VARCHAR(128) NOT NULL DEFAULT 'platform',
    "tenantId" VARCHAR(64),
    "branchId" VARCHAR(64),
    "extensionKey" VARCHAR(64) NOT NULL,
    "name" TEXT NOT NULL,
    "version" VARCHAR(32) NOT NULL,
    "publisher" VARCHAR(128),
    "description" TEXT,
    "adapterType" VARCHAR(32) NOT NULL,
    "providerKey" VARCHAR(64),
    "manifestJson" JSONB NOT NULL,
    "status" "AiExtensionStatus" NOT NULL DEFAULT 'DRAFT',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "signature" VARCHAR(128),
    "installedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_marketplace_extensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderPresence" (
    "id" TEXT NOT NULL,
    "kind" "ProviderKind" NOT NULL,
    "providerId" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "offlineUntil" TIMESTAMP(3),
    "emergencyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "activeEmergencyRequestId" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "locationUpdatedAt" TIMESTAMP(3),

    CONSTRAINT "ProviderPresence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerScheduleSlot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerScheduleSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthWorkerProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT,
    "bio" TEXT,
    "certification" TEXT,
    "experienceYears" INTEGER,
    "serviceFeeBdt" DECIMAL(12,2),
    "profilePhotoUrl" TEXT,
    "phone" TEXT,
    "acceptsHomeVisit" BOOLEAN NOT NULL DEFAULT true,
    "servicesJson" JSONB,
    "providerStatus" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "verifiedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "ratingCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HealthWorkerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HealthWorkerProfileArea" (
    "id" TEXT NOT NULL,
    "healthWorkerId" TEXT NOT NULL,
    "areaId" TEXT NOT NULL,
    "priority" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HealthWorkerProfileArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Farm" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'OTHER',
    "subType" TEXT,
    "divisionId" TEXT,
    "districtId" TEXT,
    "upazilaId" TEXT,
    "unionId" TEXT,
    "villageId" TEXT,
    "villageName" TEXT,
    "line1" TEXT,
    "locationLabel" TEXT,
    "coverPhotoUrl" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "siteId" TEXT,

    CONSTRAINT "Farm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmSite" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "coverPhotoUrl" TEXT,
    "divisionId" TEXT,
    "districtId" TEXT,
    "upazilaId" TEXT,
    "unionId" TEXT,
    "villageId" TEXT,
    "villageName" TEXT,
    "line1" TEXT,
    "locationLabel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmSite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmProfile" (
    "farmId" TEXT NOT NULL,
    "capacityHead" INTEGER,
    "ownership" VARCHAR(12),
    "licenseNo" VARCHAR(60),
    "waterSource" VARCHAR(24),
    "feedSource" VARCHAR(24),
    "note" VARCHAR(300),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmProfile_pkey" PRIMARY KEY ("farmId")
);

-- CreateTable
CREATE TABLE "FarmShed" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "capacityHead" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FarmShed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmMember" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "displayName" VARCHAR(80),
    "customerId" TEXT,
    "role" VARCHAR(10) NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'INVITED',
    "invitedById" TEXT NOT NULL,
    "monthlySalaryTk" DECIMAL(10,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmTask" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "animalId" TEXT,
    "shedId" TEXT,
    "title" VARCHAR(160) NOT NULL,
    "detail" VARCHAR(400),
    "dueOn" DATE NOT NULL,
    "assignedToMemberId" TEXT,
    "status" VARCHAR(10) NOT NULL DEFAULT 'OPEN',
    "doneByCustomerId" TEXT,
    "doneAt" TIMESTAMP(3),
    "createdByCustomerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FarmTask_pkey" PRIMARY KEY ("id")
);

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

-- CreateTable
CREATE TABLE "VaccinationGroup" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(48) NOT NULL,
    "speciesCode" VARCHAR(24) NOT NULL,
    "unit" "VaccinationUnit" NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "descriptionBn" TEXT,
    "farmTypeCode" VARCHAR(64),
    "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccinationGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineDisease" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "aliases" TEXT[],
    "notesBn" TEXT,
    "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineDisease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccinationGroupDisease" (
    "id" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "diseaseId" TEXT NOT NULL,
    "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "notesBn" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccinationGroupDisease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Flock" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "farmId" TEXT,
    "groupId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "placementDate" DATE NOT NULL,
    "ageAtPlacementDays" INTEGER NOT NULL,
    "status" "FlockStatus" NOT NULL DEFAULT 'ACTIVE',
    "closedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Flock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineRule" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(96) NOT NULL,
    "diseaseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineRuleVersion" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "status" "VaccineRuleStatus" NOT NULL DEFAULT 'DRAFT',
    "groupCodes" TEXT[],
    "sex" "VaccineRuleSex" NOT NULL DEFAULT 'ALL',
    "minAgeDays" INTEGER,
    "maxAgeDays" INTEGER,
    "doses" JSONB NOT NULL DEFAULT '[]',
    "recurringIntervalDays" INTEGER,
    "recurringGraceDays" INTEGER,
    "pregnancyPolicy" "VaccineRulePregnancyPolicy",
    "lactationPolicy" "VaccineRuleLactationPolicy",
    "unknownHistoryPolicy" "VaccineUnknownHistoryPolicy",
    "instructionsBn" TEXT,
    "sourceNote" TEXT,
    "authorUserId" TEXT,
    "reviewerUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "effectiveFrom" DATE,
    "effectiveUntil" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineRuleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineRuleCatchUp" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "minAgeDays" INTEGER NOT NULL,
    "maxAgeDays" INTEGER,
    "action" "VaccineCatchUpAction" NOT NULL,
    "doseNo" INTEGER,
    "noteBn" TEXT,

    CONSTRAINT "VaccineRuleCatchUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineProduct" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "brandNameBn" TEXT NOT NULL,
    "brandNameEn" TEXT NOT NULL,
    "genericNameBn" TEXT NOT NULL,
    "genericNameEn" TEXT NOT NULL,
    "companyId" TEXT,
    "diseaseCodes" TEXT[],
    "groupCodes" TEXT[],
    "routeBn" TEXT,
    "doseText" TEXT,
    "ageRestrictionText" TEXT,
    "storageText" TEXT,
    "registrationNumber" VARCHAR(64),
    "registrationExpiry" DATE,
    "labelVersion" VARCHAR(64),
    "labelUrl" TEXT,
    "pregnancyPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "lactationPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "reproNoteBn" TEXT,
    "milkWithdrawalDays" INTEGER,
    "meatWithdrawalDays" INTEGER,
    "availabilityChannels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "availabilityNoteBn" TEXT,
    "labelImageFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "verification" "VaccineProductVerification" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "submittedByUserId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "vetReviewedByUserId" TEXT,
    "vetReviewedAt" TIMESTAMP(3),
    "vetReviewHash" VARCHAR(64),
    "verificationRejectionReason" TEXT,

    CONSTRAINT "VaccineProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineSponsorship" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "sponsorCompanyId" TEXT NOT NULL,
    "boostScore" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "regionScope" TEXT[],
    "effectiveFrom" DATE NOT NULL,
    "effectiveUntil" DATE,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "approvedByUserId" TEXT,
    "noteInternal" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineSponsorship_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineProductSuggestionLog" (
    "id" TEXT NOT NULL,
    "planItemId" TEXT,
    "diseaseCode" VARCHAR(32) NOT NULL,
    "groupCode" VARCHAR(48) NOT NULL,
    "shownProductIds" TEXT[],
    "rankingJson" JSONB NOT NULL,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VaccineProductSuggestionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccinationSubjectSetup" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "subjectKind" "VaccinationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "groupId" TEXT,
    "historyDeclaration" "VaccinationHistoryDeclaration",
    "lactationState" "VaccinationLactationState",
    "pregnancyState" VARCHAR(16),
    "pregnancyAnsweredOn" DATE,
    "conceptionOn" DATE,
    "trackingStartOn" DATE,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccinationSubjectSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccinationEvent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "subjectKind" "VaccinationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "diseaseId" TEXT NOT NULL,
    "productId" TEXT,
    "ruleVersionId" TEXT,
    "doseNo" INTEGER,
    "administeredOn" DATE NOT NULL,
    "batchNo" TEXT,
    "expiryOn" DATE,
    "doseText" TEXT,
    "route" TEXT,
    "site" TEXT,
    "administeredByUserId" TEXT,
    "administeredByName" TEXT,
    "coveredCount" INTEGER,
    "source" "VaccinationRecordSource" NOT NULL,
    "verification" "VaccinationVerification" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "evidenceUploadId" TEXT,
    "snapshotJson" JSONB,
    "notes" TEXT,
    "dedupeKey" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "VaccinationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccinationPlan" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "subjectKind" "VaccinationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "status" "VaccinationPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "evaluatedOn" DATE NOT NULL,
    "engineVersion" VARCHAR(32) NOT NULL,
    "snapshotJson" JSONB NOT NULL,
    "vetNoteBn" TEXT,
    "createdByUserId" TEXT,
    "authorizedByUserId" TEXT,
    "authorizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccinationPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccinationPlanItem" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "diseaseId" TEXT NOT NULL,
    "ruleVersionId" TEXT,
    "doseNo" INTEGER,
    "plannedOn" DATE NOT NULL,
    "windowEndOn" DATE,
    "engineStatus" VARCHAR(32) NOT NULL,
    "status" "VaccinationPlanItemStatus" NOT NULL DEFAULT 'PLANNED',
    "productId" TEXT,
    "visitKey" VARCHAR(32),
    "vetNoteBn" TEXT,
    "overrideReason" TEXT,
    "completedEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccinationPlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineReminder" (
    "id" TEXT NOT NULL,
    "planItemId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "kind" "VaccineReminderKind" NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 0,
    "scheduledFor" DATE NOT NULL,
    "status" "VaccineReminderStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "dedupeKey" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineReminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VaccineCoAdminRule" (
    "id" TEXT NOT NULL,
    "diseaseAId" TEXT NOT NULL,
    "diseaseBId" TEXT NOT NULL,
    "groupCode" VARCHAR(48),
    "state" "VaccineCoAdminState" NOT NULL,
    "conditionsBn" TEXT,
    "sourceNote" TEXT,
    "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "reviewerUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VaccineCoAdminRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderServiceOffering" (
    "id" TEXT NOT NULL,
    "kind" "ProviderKind" NOT NULL,
    "providerId" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "mode" "ProviderServiceMode" NOT NULL,
    "priceBdt" DECIMAL(12,2) NOT NULL,
    "durationMinutes" INTEGER,
    "species" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "bookingModes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "adminHidden" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "catalogId" TEXT,
    "approval" "OfferingApproval" NOT NULL DEFAULT 'APPROVED',
    "approvalNote" TEXT,
    "includes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pendingEdit" JSONB,
    "pendingEditAt" TIMESTAMP(3),
    "pendingEditNote" TEXT,
    "ratingAvg" DECIMAL(3,2) NOT NULL DEFAULT 0,
    "ratingCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderServiceOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderServiceImage" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "uploadedFileId" TEXT NOT NULL,
    "isCover" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "approval" "OfferingApproval" NOT NULL DEFAULT 'PENDING',
    "approvalNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderServiceImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderServiceReview" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "comment" VARCHAR(1000),
    "status" "ReviewStatus" NOT NULL DEFAULT 'APPROVED',
    "reply" VARCHAR(500),
    "repliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderServiceReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerDocument" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "PartnerApplicantRole" NOT NULL,
    "type" "PartnerDocumentType" NOT NULL,
    "title" TEXT,
    "uploadedFileId" TEXT NOT NULL,
    "reviewStatus" "PartnerDocumentReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoctorTrack" (
    "id" TEXT NOT NULL,
    "doctorProfileId" TEXT NOT NULL,
    "kind" "DoctorTrackKind" NOT NULL,
    "status" "ProviderStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "practiceName" TEXT,
    "practiceType" TEXT,
    "practiceAddress" TEXT,
    "practiceLicenseNo" TEXT,
    "petSpecies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "yearsPracticing" INTEGER,
    "monthlyCases" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DoctorTrack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCatalogItem" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "titleBn" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "providerKinds" "ProviderKind"[],
    "species" TEXT[],
    "mode" "ProviderServiceMode" NOT NULL,
    "minPriceBdt" DECIMAL(12,2),
    "maxPriceBdt" DECIMAL(12,2),
    "suggestedDurationMinutes" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "includes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceCatalogItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogCategory" (
    "id" TEXT NOT NULL,
    "parentId" TEXT,
    "key" VARCHAR(64) NOT NULL,
    "nameBn" VARCHAR(80) NOT NULL,
    "description" VARCHAR(300),
    "icon" VARCHAR(40),
    "speciesTrack" VARCHAR(24),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceCatalogCategory" (
    "catalogId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,

    CONSTRAINT "ServiceCatalogCategory_pkey" PRIMARY KEY ("catalogId","categoryId")
);

-- CreateTable
CREATE TABLE "ServiceCatalogMedia" (
    "id" TEXT NOT NULL,
    "catalogId" TEXT NOT NULL,
    "kind" "MediaKind" NOT NULL,
    "uploadedFileId" TEXT,
    "mediaAssetId" TEXT,
    "isCover" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceCatalogMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderServiceVideo" (
    "id" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "mediaAssetId" TEXT NOT NULL,
    "approval" "OfferingApproval" NOT NULL DEFAULT 'PENDING',
    "approvalNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderServiceVideo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "uploadedFileId" TEXT,
    "kind" "MediaKind" NOT NULL,
    "status" "MediaAssetStatus" NOT NULL DEFAULT 'UPLOADING',
    "purpose" "MobileUploadPurpose" NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "uploadedByUserId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "originalKey" TEXT NOT NULL,
    "sha256" VARCHAR(64),
    "relatedType" VARCHAR(64),
    "relatedId" VARCHAR(64),
    "durationMs" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "videoCodec" VARCHAR(32),
    "audioCodec" VARCHAR(32),
    "bitRate" INTEGER,
    "hlsMasterKey" TEXT,
    "posterKey" TEXT,
    "processingProgress" INTEGER NOT NULL DEFAULT 0,
    "processingError" TEXT,
    "processedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaVariant" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "kind" "MediaVariantKind" NOT NULL,
    "label" VARCHAR(32) NOT NULL,
    "key" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "bitrateKbps" INTEGER,
    "sizeBytes" BIGINT,
    "segmentCount" INTEGER,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaUpload" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "mode" "MediaUploadMode" NOT NULL,
    "status" "MediaUploadStatus" NOT NULL DEFAULT 'INITIATED',
    "storageKey" TEXT NOT NULL,
    "storageUploadId" TEXT,
    "declaredMime" TEXT,
    "sizeBytes" BIGINT NOT NULL,
    "partSizeBytes" INTEGER,
    "partCount" INTEGER,
    "clientSha256" VARCHAR(64),
    "idempotencyKey" VARCHAR(80),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    "abortedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaUpload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaProcessingJob" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "type" "MediaJobType" NOT NULL,
    "status" "MediaJobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "queueJobId" TEXT,
    "error" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MediaProcessingJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAccessPermission" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "granteeUserId" TEXT,
    "granteeRole" VARCHAR(32),
    "access" "MediaAccessLevel" NOT NULL DEFAULT 'VIEW',
    "grantedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAccessPermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MediaAuditLog" (
    "id" TEXT NOT NULL,
    "assetId" TEXT,
    "actorUserId" TEXT,
    "action" VARCHAR(48) NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactViolation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "field" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "kinds" TEXT[],
    "samples" TEXT[],
    "imageUrl" TEXT,
    "strikeNo" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "verificationRemoved" BOOLEAN NOT NULL DEFAULT false,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactViolation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerPublicProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "photoFileId" TEXT,
    "coverFileId" TEXT,
    "pendingPhotoFileId" TEXT,
    "pendingCoverFileId" TEXT,
    "photoNote" TEXT,
    "coverNote" TEXT,
    "mediaSubmittedAt" TIMESTAMP(3),
    "workplaceName" TEXT,
    "workplaceAddress" TEXT,
    "permanentDistrictId" TEXT,
    "permanentUpazilaId" TEXT,
    "permanentAddress" TEXT,
    "presentDistrictId" TEXT,
    "presentUpazilaId" TEXT,
    "presentAddress" TEXT,
    "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "specialities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "experiences" JSONB,
    "education" JSONB,
    "links" JSONB,
    "visibility" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerPublicProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WalletAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "balanceBdt" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WalletAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WalletTransaction" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "amountBdt" DECIMAL(14,2) NOT NULL,
    "balanceAfterBdt" DECIMAL(14,2) NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "serviceRequestId" TEXT,
    "paymentId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServicePayment" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "amountBdt" DECIMAL(12,2) NOT NULL,
    "method" TEXT NOT NULL,
    "provider" TEXT,
    "externalId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "processingPct" DECIMAL(5,2) NOT NULL,
    "platformPct" DECIMAL(5,2) NOT NULL,
    "processingFeeBdt" DECIMAL(12,2) NOT NULL,
    "platformFeeBdt" DECIMAL(12,2) NOT NULL,
    "providerNetBdt" DECIMAL(12,2) NOT NULL,
    "refundedBdt" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "idempotencyKey" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServicePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceVisitProof" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "providerUserId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "mediaUrl" TEXT NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceVisitProof_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceDispute" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "providerClaim" TEXT,
    "customerClaim" TEXT,
    "decision" TEXT,
    "decisionNote" TEXT,
    "decidedByAdminId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ServiceDispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderLocationPoint" (
    "id" TEXT NOT NULL,
    "kind" "ProviderKind" NOT NULL,
    "providerId" TEXT NOT NULL,
    "serviceRequestId" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "accuracyM" DOUBLE PRECISION,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProviderLocationPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedRequirementSet" (
    "id" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "status" "FeedRequirementSetStatus" NOT NULL DEFAULT 'DRAFT',
    "coefficients" JSONB NOT NULL,
    "sourceNote" TEXT,
    "authorUserId" TEXT,
    "reviewerUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedRequirementSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedPriceMain" (
    "id" TEXT NOT NULL,
    "ingredientCode" VARCHAR(96) NOT NULL,
    "regionKey" VARCHAR(64) NOT NULL DEFAULT '',
    "priceBdtPerKg" DECIMAL(10,2) NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedPriceMain_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedPriceChangeRequest" (
    "id" TEXT NOT NULL,
    "ingredientCode" VARCHAR(96) NOT NULL,
    "regionKey" VARCHAR(64) NOT NULL DEFAULT '',
    "proposerKind" "FeedPriceProposerKind" NOT NULL,
    "proposerUserId" TEXT NOT NULL,
    "proposedPriceBdtPerKg" DECIMAL(10,2) NOT NULL,
    "note" TEXT,
    "status" "FeedPriceChangeStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedByUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedPriceChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedPriceAudit" (
    "id" TEXT NOT NULL,
    "ingredientCode" VARCHAR(96) NOT NULL,
    "regionKey" VARCHAR(64) NOT NULL DEFAULT '',
    "oldPriceBdtPerKg" DECIMAL(10,2),
    "newPriceBdtPerKg" DECIMAL(10,2) NOT NULL,
    "source" "FeedPriceAuditSource" NOT NULL,
    "requestId" TEXT,
    "changedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeedPriceAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedRationPlan" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "animalId" TEXT,
    "requirementSetId" TEXT NOT NULL,
    "status" "FeedRationPlanStatus" NOT NULL DEFAULT 'ACTIVE',
    "input" JSONB NOT NULL,
    "requirement" JSONB NOT NULL,
    "selectedTier" VARCHAR(16) NOT NULL,
    "recommendedTier" VARCHAR(16),
    "ration" JSONB NOT NULL,
    "costBdtPerDay" DECIMAL(10,2) NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "kind" VARCHAR(16),
    "packageKey" VARCHAR(16),
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "source" VARCHAR(16) NOT NULL DEFAULT 'FARMER',
    "createdByUserId" TEXT,
    "meta" JSONB,

    CONSTRAINT "FeedRationPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedOversightEvent" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" VARCHAR(32) NOT NULL,
    "actorKind" VARCHAR(16) NOT NULL DEFAULT 'SPECIALIST',
    "actorUserId" TEXT,
    "actorLabel" VARCHAR(160),
    "customerId" TEXT,
    "animalId" TEXT,
    "planId" TEXT,
    "reasonCode" VARCHAR(32),
    "noteBn" TEXT,
    "detail" JSONB,

    CONSTRAINT "FeedOversightEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PartnerFreeSlot" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 1,
    "mode" TEXT NOT NULL DEFAULT 'TEXT',
    "animalTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartnerFreeSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeSlotBooking" (
    "id" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'BOOKED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "FreeSlotBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PointLedger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PointLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeQuestionComment" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "authorRole" VARCHAR(16) NOT NULL,
    "body" VARCHAR(1000) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'VISIBLE',
    "hiddenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreeQuestionComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeQuestionCommentReport" (
    "id" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "reporterUserId" TEXT NOT NULL,
    "reason" VARCHAR(300),
    "status" VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "FreeQuestionCommentReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneRewardPeriod" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "topN" INTEGER NOT NULL DEFAULT 3,
    "minPoints" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "FreeZoneRewardPeriod_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneRewardPrize" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" VARCHAR(300),

    CONSTRAINT "FreeZoneRewardPrize_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneRewardWinner" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "points" INTEGER NOT NULL,
    "prizeTitle" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "adminNote" VARCHAR(300),
    "awardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreeZoneRewardWinner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneRewardAppeal" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "note" VARCHAR(1000) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "adminNote" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreeZoneRewardAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeZoneReview" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" VARCHAR(1000),
    "status" TEXT NOT NULL DEFAULT 'APPROVED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreeZoneReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormTarget" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(48) NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "notesBn" TEXT,
    "status" "VaccinationCatalogStatus" NOT NULL DEFAULT 'DRAFT',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormTarget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormRule" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(96) NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormRuleVersion" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "status" "VaccineRuleStatus" NOT NULL DEFAULT 'DRAFT',
    "groupCodes" TEXT[],
    "scheduleMode" "DewormScheduleMode" NOT NULL DEFAULT 'ROUTINE',
    "sex" "VaccineRuleSex" NOT NULL DEFAULT 'ALL',
    "minAgeDays" INTEGER,
    "maxAgeDays" INTEGER,
    "bands" JSONB NOT NULL DEFAULT '[]',
    "weightRequired" BOOLEAN NOT NULL DEFAULT true,
    "weightMaxAgeDays" INTEGER,
    "pregnancyPolicy" "DewormReproPolicy",
    "lactationPolicy" "DewormReproPolicy",
    "unknownHistoryPolicy" "DewormUnknownHistoryPolicy",
    "instructionsBn" TEXT,
    "sourceNote" TEXT,
    "authorUserId" TEXT,
    "reviewerUserId" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "vetReviewedByUserId" TEXT,
    "vetReviewedAt" TIMESTAMP(3),
    "vetReviewHash" VARCHAR(64),
    "activatedAt" TIMESTAMP(3),
    "effectiveFrom" DATE,
    "effectiveUntil" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormRuleVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormSubjectSetup" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "subjectKind" "VaccinationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "historyDeclaration" "VaccinationHistoryDeclaration",
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormSubjectSetup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormEvent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "subjectKind" "VaccinationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "ruleVersionId" TEXT,
    "administeredOn" DATE NOT NULL,
    "weightKg" DECIMAL(8,2),
    "doseText" TEXT,
    "batchNo" TEXT,
    "administeredByUserId" TEXT,
    "administeredByName" TEXT,
    "coveredCount" INTEGER,
    "source" "VaccinationRecordSource" NOT NULL,
    "verification" "VaccinationVerification" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "notes" TEXT,
    "dedupeKey" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "productId" TEXT,
    "ownerTypedName" VARCHAR(80),
    "datePrecision" VARCHAR(8) NOT NULL DEFAULT 'EXACT',
    "reportedTimesLastYear" SMALLINT,
    "proofUploadIds" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "DewormEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormPlan" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "subjectKind" "VaccinationSubjectKind" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "status" "VaccinationPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "evaluatedOn" DATE NOT NULL,
    "engineVersion" VARCHAR(32) NOT NULL,
    "snapshotJson" JSONB NOT NULL,
    "vetNoteBn" TEXT,
    "createdByUserId" TEXT,
    "authorizedByUserId" TEXT,
    "authorizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormPlanItem" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "ruleVersionId" TEXT,
    "treatmentNo" INTEGER,
    "plannedOn" DATE NOT NULL,
    "windowEndOn" DATE,
    "engineStatus" VARCHAR(32) NOT NULL,
    "status" "VaccinationPlanItemStatus" NOT NULL DEFAULT 'PLANNED',
    "vetNoteBn" TEXT,
    "overrideReason" TEXT,
    "completedEventId" TEXT,
    "productId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormPlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormReminder" (
    "id" TEXT NOT NULL,
    "planItemId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "kind" "VaccineReminderKind" NOT NULL,
    "leadDays" INTEGER NOT NULL DEFAULT 0,
    "scheduledFor" DATE NOT NULL,
    "status" "VaccineReminderStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "dedupeKey" VARCHAR(160) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormReminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormProduct" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "brandNameBn" TEXT NOT NULL,
    "brandNameEn" TEXT NOT NULL,
    "genericNameBn" TEXT NOT NULL,
    "genericNameEn" TEXT NOT NULL,
    "companyId" TEXT,
    "targetCodes" TEXT[],
    "groupCodes" TEXT[],
    "drugClass" VARCHAR(64),
    "routeBn" TEXT,
    "labelDoseText" TEXT,
    "ageRestrictionText" TEXT,
    "meatDays" INTEGER,
    "meatProhibited" BOOLEAN NOT NULL DEFAULT false,
    "milkHours" INTEGER,
    "milkProhibited" BOOLEAN NOT NULL DEFAULT false,
    "eggDays" INTEGER,
    "eggProhibited" BOOLEAN NOT NULL DEFAULT false,
    "registrationNumber" VARCHAR(64),
    "registrationExpiry" DATE,
    "labelVersion" VARCHAR(64),
    "labelUrl" TEXT,
    "verification" "VaccineProductVerification" NOT NULL DEFAULT 'UNVERIFIED',
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "pregnancyEarlyPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "pregnancyMidPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "pregnancyLatePolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "submittedByUserId" TEXT,
    "submittedAt" TIMESTAMP(3),
    "vetReviewedByUserId" TEXT,
    "vetReviewedAt" TIMESTAMP(3),
    "vetReviewHash" VARCHAR(64),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "pregnancyPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "lactationPolicy" VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
    "reproNoteBn" TEXT,
    "useCategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "parasiteClasses" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dosageForm" VARCHAR(24),
    "strengthText" TEXT,
    "labelImageFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourceNote" TEXT,
    "sourceConfidence" VARCHAR(16),
    "doseSpec" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MedicineQualityReport" (
    "id" TEXT NOT NULL,
    "brandId" TEXT,
    "vaccineProductId" TEXT,
    "dewormProductId" TEXT,
    "companyId" TEXT NOT NULL,
    "reporterUserId" TEXT,
    "reporterType" VARCHAR(16) NOT NULL,
    "category" VARCHAR(24) NOT NULL,
    "severity" VARCHAR(16) NOT NULL,
    "description" TEXT NOT NULL,
    "batchNo" VARCHAR(64),
    "status" VARCHAR(20) NOT NULL DEFAULT 'NEW',
    "companyResponse" TEXT,
    "respondedAt" TIMESTAMP(3),
    "adminNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MedicineQualityReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalSpecies" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "kind" "AnimalKind" NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "requiredAngles" "AnimalPhotoAngle"[],
    "minPhotos" INTEGER NOT NULL DEFAULT 1,
    "farmTypeCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnimalSpecies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalBreed" (
    "id" TEXT NOT NULL,
    "speciesId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "labelBn" TEXT NOT NULL,
    "labelEn" TEXT NOT NULL,
    "imageUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnimalBreed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Animal" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "farmId" TEXT,
    "shedId" TEXT,
    "stage" VARCHAR(16),
    "stageSince" DATE,
    "kind" "AnimalKind" NOT NULL,
    "speciesId" TEXT NOT NULL,
    "breedId" TEXT,
    "breedNote" TEXT,
    "name" TEXT,
    "sex" "AnimalSex" NOT NULL DEFAULT 'UNKNOWN',
    "dateOfBirth" DATE,
    "dobIsApproximate" BOOLEAN NOT NULL DEFAULT false,
    "color" TEXT,
    "tagNumber" TEXT,
    "qrCodePayload" TEXT,
    "notes" TEXT,
    "status" "AnimalLifeStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Animal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalPhoto" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "angle" "AnimalPhotoAngle" NOT NULL,
    "mediaAssetId" TEXT,
    "url" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnimalPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalMeasurement" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "source" "AnimalWeightSource" NOT NULL,
    "weightKg" DECIMAL(10,3),
    "heartGirthCm" DECIMAL(8,2),
    "bodyLengthCm" DECIMAL(8,2),
    "confidence" DECIMAL(5,4),
    "note" TEXT,
    "measuredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnimalMeasurement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalDailyCheckin" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dayKey" VARCHAR(10) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "signs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnimalDailyCheckin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalAnalysis" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "status" "AnimalAnalysisStatus" NOT NULL DEFAULT 'PENDING',
    "modelId" TEXT,
    "estimatedWeightKg" DECIMAL(10,3),
    "confidence" DECIMAL(5,4),
    "detectedBreedCode" TEXT,
    "detectedColor" TEXT,
    "bodyCondition" TEXT,
    "result" JSONB,
    "nextSteps" JSONB,
    "errorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "AnimalAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormProductPack" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "packType" VARCHAR(16) NOT NULL,
    "quantity" DECIMAL(10,2) NOT NULL,
    "unit" VARCHAR(12) NOT NULL,
    "packLabel" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormProductPack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormProductPrice" (
    "id" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "priceKind" VARCHAR(8) NOT NULL DEFAULT 'MRP',
    "amountBdt" DECIMAL(10,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "source" VARCHAR(160),
    "note" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DewormProductPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicalReviewer" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "domain" VARCHAR(24) NOT NULL DEFAULT 'DEWORMING',
    "role" VARCHAR(16) NOT NULL,
    "vetLicenseNo" VARCHAR(64),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "grantedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClinicalReviewer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicalVerificationEvent" (
    "id" TEXT NOT NULL,
    "domain" VARCHAR(24) NOT NULL DEFAULT 'DEWORMING',
    "entityType" VARCHAR(16) NOT NULL,
    "entityId" TEXT NOT NULL,
    "entityLabel" TEXT,
    "action" VARCHAR(24) NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" VARCHAR(16) NOT NULL,
    "checklist" JSONB,
    "note" TEXT,
    "contentHash" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicalVerificationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PregnancyStageProfile" (
    "id" TEXT NOT NULL,
    "speciesCode" VARCHAR(24) NOT NULL,
    "gestationDays" INTEGER NOT NULL,
    "earlyUntilDay" INTEGER NOT NULL,
    "lateFromDay" INTEGER NOT NULL,
    "status" VARCHAR(12) NOT NULL DEFAULT 'DRAFT',
    "noteBn" TEXT,
    "verifiedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PregnancyStageProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormSponsorList" (
    "id" TEXT NOT NULL,
    "genericKey" VARCHAR(160) NOT NULL,
    "dosageForm" VARCHAR(24) NOT NULL,
    "speciesFamily" VARCHAR(24) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" DATE,
    "effectiveUntil" DATE,
    "noteInternal" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormSponsorList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormSponsorEntry" (
    "id" TEXT NOT NULL,
    "listId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DewormSponsorEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DewormSponsorEvent" (
    "id" TEXT NOT NULL,
    "genericKey" VARCHAR(160) NOT NULL,
    "dosageForm" VARCHAR(24) NOT NULL,
    "speciesFamily" VARCHAR(24) NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "actorUserId" TEXT,
    "beforeJson" JSONB,
    "afterJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DewormSponsorEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdCatalogProduct" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "nameBn" VARCHAR(200) NOT NULL,
    "nameEn" VARCHAR(200) NOT NULL,
    "taglineBn" VARCHAR(300),
    "category" VARCHAR(32) NOT NULL,
    "kind" VARCHAR(16) NOT NULL DEFAULT 'CATALOG',
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "vetStatus" VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    "priceTkPerKg" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "costTkPerKg" DECIMAL(10,2),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "profile" JSONB NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdCatalogProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdCatalogProductAudit" (
    "id" TEXT NOT NULL,
    "productCode" VARCHAR(64) NOT NULL,
    "action" VARCHAR(16) NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorUserId" TEXT,
    "reason" TEXT,
    "changedFields" JSONB NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PdCatalogProductAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdCatalogProductMedia" (
    "id" TEXT NOT NULL,
    "productCode" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "fileId" TEXT NOT NULL,
    "titleBn" VARCHAR(200),
    "captionBn" VARCHAR(500),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isCover" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdCatalogProductMedia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PdProductOrder" (
    "id" TEXT NOT NULL,
    "orderNo" VARCHAR(32) NOT NULL,
    "userId" TEXT NOT NULL,
    "customerProfileId" TEXT,
    "productCode" VARCHAR(64) NOT NULL,
    "productNameBn" VARCHAR(200) NOT NULL,
    "packKg" DECIMAL(8,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPriceTk" DECIMAL(10,2) NOT NULL,
    "totalTk" DECIMAL(12,2) NOT NULL,
    "contactName" VARCHAR(120) NOT NULL,
    "contactPhone" VARCHAR(32) NOT NULL,
    "address" VARCHAR(400) NOT NULL,
    "note" VARCHAR(500),
    "status" VARCHAR(16) NOT NULL DEFAULT 'NEW',
    "adminNote" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PdProductOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmFeedStock" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "feedCode" VARCHAR(96) NOT NULL,
    "nameBn" VARCHAR(160) NOT NULL,
    "klass" VARCHAR(32),
    "priceTkPerKg" DECIMAL(10,2),
    "onHandKg" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "reorderDays" INTEGER NOT NULL DEFAULT 5,
    "bagKg" DECIMAL(8,3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FarmFeedStock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmFeedLedger" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "stockId" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "deltaKg" DECIMAL(12,3) NOT NULL,
    "unitPriceTk" DECIMAL(10,2),
    "totalTk" DECIMAL(12,2),
    "supplier" VARCHAR(120),
    "note" VARCHAR(300),
    "occurredOn" DATE NOT NULL,
    "idempotencyKey" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FarmFeedLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnimalStageEvent" (
    "id" TEXT NOT NULL,
    "animalId" TEXT NOT NULL,
    "stage" VARCHAR(16) NOT NULL,
    "fromStage" VARCHAR(16),
    "setOn" DATE NOT NULL,
    "source" VARCHAR(12) NOT NULL DEFAULT 'OWNER',
    "note" VARCHAR(200),
    "recordedByCustomerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "AnimalStageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmDailyLog" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "animalId" TEXT,
    "shedId" TEXT,
    "stage" VARCHAR(16),
    "session" VARCHAR(8),
    "quantity" DECIMAL(10,3),
    "unit" VARCHAR(6),
    "asPerRation" BOOLEAN NOT NULL DEFAULT false,
    "title" VARCHAR(120),
    "note" VARCHAR(300),
    "loggedOn" DATE NOT NULL,
    "recordedByCustomerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FarmDailyLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmChangeRequest" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "animalId" TEXT,
    "payload" JSONB NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'PENDING',
    "requestedByCustomerId" TEXT NOT NULL,
    "decidedByCustomerId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FarmChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FarmLedgerEntry" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "direction" VARCHAR(8) NOT NULL,
    "category" VARCHAR(16) NOT NULL,
    "amountTk" DECIMAL(12,2) NOT NULL,
    "occurredOn" DATE NOT NULL,
    "shedId" TEXT,
    "stage" VARCHAR(16),
    "animalId" TEXT,
    "counterparty" VARCHAR(120),
    "quantity" DECIMAL(12,3),
    "unit" VARCHAR(8),
    "unitPriceTk" DECIMAL(10,2),
    "note" VARCHAR(300),
    "recordedByCustomerId" TEXT NOT NULL,
    "sourceKey" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "FarmLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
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

-- CreateTable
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

-- CreateTable
CREATE TABLE "FarmDayClose" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "summary" JSONB NOT NULL,
    "note" VARCHAR(300),
    "closedByCustomerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FarmDayClose_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeedIngredientSpec" (
    "id" TEXT NOT NULL,
    "ingredientCode" VARCHAR(96) NOT NULL,
    "scope" VARCHAR(16) NOT NULL,
    "supplierCode" VARCHAR(64) NOT NULL,
    "supplierName" VARCHAR(200) NOT NULL,
    "batchNo" VARCHAR(64),
    "batchKey" VARCHAR(64) NOT NULL DEFAULT '',
    "composition" JSONB NOT NULL,
    "coaRef" VARCHAR(200) NOT NULL,
    "analysedOn" VARCHAR(10),
    "validFrom" VARCHAR(10),
    "validUntil" VARCHAR(10),
    "status" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "createdByUserId" TEXT,
    "updatedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FeedIngredientSpec_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedConsultation" (
    "id" TEXT NOT NULL,
    "mode" "TelemedConsultationMode" NOT NULL,
    "status" "TelemedConsultationStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "patientUserId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "feePoisha" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BDT',
    "responseWindowSeconds" INTEGER NOT NULL DEFAULT 600,
    "respondBy" TIMESTAMP(3),
    "scheduledStart" TIMESTAMP(3),
    "scheduledEnd" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "disputeWindowEndsAt" TIMESTAMP(3),
    "intakeAnimalType" TEXT,
    "intakeAnimalId" TEXT,
    "intakeProblem" VARCHAR(500),
    "paymentRedirectUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedConsultation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedConsultationEvent" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "fromStatus" "TelemedConsultationStatus",
    "toStatus" "TelemedConsultationStatus" NOT NULL,
    "actorUserId" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedConsultationEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPayment" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "customerUserId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'EPS',
    "merchantTransactionId" TEXT NOT NULL,
    "gatewayTransactionId" TEXT,
    "amountPoisha" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BDT',
    "status" "TelemedPaymentStatus" NOT NULL DEFAULT 'INITIATED',
    "idempotencyKey" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPaymentTransaction" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "externalEventId" TEXT,
    "responseRedacted" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedPaymentTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedLedgerEntry" (
    "id" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "account" TEXT NOT NULL,
    "debitPoisha" BIGINT NOT NULL DEFAULT 0,
    "creditPoisha" BIGINT NOT NULL DEFAULT 0,
    "memo" TEXT,
    "paymentId" TEXT,
    "consultationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedDoctorEarning" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "amountPoisha" BIGINT NOT NULL,
    "status" "TelemedEarningStatus" NOT NULL DEFAULT 'PENDING',
    "completedAt" TIMESTAMP(3) NOT NULL,
    "disputeWindowEndsAt" TIMESTAMP(3) NOT NULL,
    "payoutId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedDoctorEarning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedDoctorPayout" (
    "id" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "periodYear" INTEGER NOT NULL,
    "periodMonth" INTEGER NOT NULL,
    "amountPoisha" BIGINT NOT NULL,
    "status" "TelemedPayoutStatus" NOT NULL DEFAULT 'PLANNED',
    "idempotencyKey" TEXT NOT NULL,
    "transferReference" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedDoctorPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedVideoCall" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "roomName" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" "TelemedCallStatus" NOT NULL DEFAULT 'RINGING',
    "initiatedByUserId" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "joinedUserIds" TEXT[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "ringStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSeconds" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedVideoCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedVideoCallEvent" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "actorUserId" TEXT,
    "externalEventId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedVideoCallEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPayoutAccount" (
    "id" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "method" "TelemedPayoutMethod" NOT NULL,
    "accountName" TEXT NOT NULL,
    "bankName" TEXT,
    "branchName" TEXT,
    "routingNumber" TEXT,
    "encryptedAccountNumber" TEXT NOT NULL,
    "maskedAccountNumber" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "disabledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedPayoutAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedWebhookSeen" (
    "eventId" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedWebhookSeen_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "TelemedConversation" (
    "id" TEXT NOT NULL,
    "serviceRequestId" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "closesAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedConversationRead" (
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "upToSeq" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedConversationRead_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "TelemedMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "senderUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "text" TEXT,
    "attachmentId" TEXT,
    "clientMsgId" TEXT NOT NULL,
    "replyToId" TEXT,
    "forwarded" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedMessageReaction" (
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedMessageReaction_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateTable
CREATE TABLE "TelemedAttachment" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "uploaderUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storagePath" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelemedAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMute" (
    "id" TEXT NOT NULL,
    "muterUserId" TEXT NOT NULL,
    "mutedUserId" TEXT NOT NULL,
    "mutedUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatMute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatBlock" (
    "id" TEXT NOT NULL,
    "blockerUserId" TEXT NOT NULL,
    "blockedUserId" TEXT NOT NULL,
    "blockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatBlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedPrescription" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "conversationId" TEXT,
    "doctorUserId" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "serial" TEXT,
    "data" JSONB NOT NULL,
    "followUpDays" INTEGER,
    "followUpAt" TIMESTAMP(3),
    "chatWindowHours" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedPrescription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedQuestionnaire" (
    "id" TEXT NOT NULL,
    "consultationId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "doctorUserId" TEXT NOT NULL,
    "patientUserId" TEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "questions" JSONB NOT NULL,
    "answers" JSONB,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedQuestionnaire_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedQuestionCategory" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedQuestionCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedQuestionItem" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "text" VARCHAR(200) NOT NULL,
    "type" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "unit" VARCHAR(20),
    "answerKey" VARCHAR(40),
    "species" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedQuestionItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedQuestionSet" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(80) NOT NULL,
    "itemCodes" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedQuestionSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedSpeciesGroup" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" VARCHAR(60) NOT NULL,
    "speciesCodes" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedSpeciesGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelemedClinicalTerm" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "code" TEXT NOT NULL,
    "label" VARCHAR(120) NOT NULL,
    "groups" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelemedClinicalTerm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogImportBatch" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(16) NOT NULL,
    "sourceFile" VARCHAR(200) NOT NULL,
    "checksum" VARCHAR(64) NOT NULL,
    "version" VARCHAR(16),
    "generatedAt" VARCHAR(32),
    "recordCount" INTEGER NOT NULL DEFAULT 0,
    "meta" JSONB NOT NULL DEFAULT '{}',
    "status" VARCHAR(16) NOT NULL DEFAULT 'STAGED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogImportBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogStagingCategory" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "parentCode" VARCHAR(64),
    "nameBn" VARCHAR(200) NOT NULL,
    "nameEn" VARCHAR(200) NOT NULL,
    "scope" VARCHAR(16),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogStagingCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogStagingProduct" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "nameEn" VARCHAR(300) NOT NULL,
    "categoryCode" VARCHAR(64),
    "audience" VARCHAR(16),
    "source" VARCHAR(32),
    "reviewFlag" VARCHAR(40),
    "variantCount" INTEGER NOT NULL DEFAULT 0,
    "listingCount" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,
    "reviewState" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "reviewNote" VARCHAR(500),
    "promotedAt" TIMESTAMP(3),
    "promotedRef" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogStagingProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogStagingMedicine" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "brandName" VARCHAR(300) NOT NULL,
    "genericCode" VARCHAR(64),
    "genericName" VARCHAR(400),
    "manufacturer" VARCHAR(200),
    "dosageForm" VARCHAR(80),
    "categoryCode" VARCHAR(64),
    "audience" VARCHAR(16),
    "originTag" VARCHAR(24),
    "reviewFlag" VARCHAR(40),
    "variantCount" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL,
    "reviewState" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "reviewNote" VARCHAR(500),
    "promotedAt" TIMESTAMP(3),
    "promotedRef" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogStagingMedicine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogMedicineGeneric" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(400) NOT NULL,
    "refStatus" VARCHAR(12) NOT NULL DEFAULT 'PENDING',
    "refSource" VARCHAR(24),
    "refFetchedAt" TIMESTAMP(3),
    "refComponents" JSONB,
    "withdrawalMilkDays" INTEGER,
    "withdrawalMeatDays" INTEGER,
    "prescriptionRequired" BOOLEAN,
    "doctorNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogMedicineGeneric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogMedicine" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "brandName" VARCHAR(300) NOT NULL,
    "displayName" VARCHAR(400) NOT NULL,
    "genericId" TEXT,
    "manufacturer" VARCHAR(200),
    "dosageForm" VARCHAR(80),
    "categoryCode" VARCHAR(64),
    "audience" VARCHAR(16),
    "originTag" VARCHAR(24),
    "speciesHint" TEXT[],
    "source" VARCHAR(32),
    "sourceRef" VARCHAR(500),
    "notes" TEXT,
    "withdrawalMilkDays" INTEGER,
    "withdrawalMeatDays" INTEGER,
    "prescriptionRequired" BOOLEAN,
    "doctorNotes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "reviewStatus" VARCHAR(12) NOT NULL DEFAULT 'ACTIVE',
    "postponedUntil" TIMESTAMP(3),
    "reviewNote" TEXT,
    "companyId" TEXT,
    "productType" VARCHAR(16),
    "sourceClinical" JSONB,
    "animalTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "importFlags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourceGroup" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogMedicine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogMedicineCompany" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "country" VARCHAR(80),
    "contact" VARCHAR(200),
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogMedicineCompany_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogMedicineVariant" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "medicineId" TEXT NOT NULL,
    "name" VARCHAR(400) NOT NULL,
    "strength" VARCHAR(120),
    "packSize" VARCHAR(60),
    "packUnit" VARCHAR(24),
    "sku" VARCHAR(80),
    "priceRefBdt" DECIMAL(12,2),
    "priceSellBdt" DECIMAL(12,2),
    "stockStatus" VARCHAR(24),
    "listing" JSONB,
    "images" JSONB,
    "sourceSite" VARCHAR(80),
    "sourceProductId" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogMedicineVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductCategory" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "parentId" TEXT,
    "nameEn" VARCHAR(160) NOT NULL,
    "nameBn" VARCHAR(160),
    "scope" VARCHAR(24),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductCategoryLink" (
    "productId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogProductCategoryLink_pkey" PRIMARY KEY ("productId","categoryId")
);

-- CreateTable
CREATE TABLE "CatalogProduct" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "nameEn" VARCHAR(300) NOT NULL,
    "nameBn" VARCHAR(300),
    "brand" VARCHAR(200),
    "brandId" TEXT,
    "manufacturer" VARCHAR(200),
    "categoryId" TEXT,
    "audience" VARCHAR(16),
    "originTag" VARCHAR(24),
    "description" TEXT,
    "notes" TEXT,
    "shortDescription" TEXT,
    "longDescription" TEXT,
    "uses" TEXT,
    "ingredients" TEXT,
    "instructions" TEXT,
    "warnings" TEXT,
    "contraindications" TEXT,
    "contentMeta" JSONB,
    "contentVerifiedAt" TIMESTAMP(3),
    "matchMethod" VARCHAR(80),
    "matchConfidence" VARCHAR(8),
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProduct_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductVariant" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "productId" TEXT NOT NULL,
    "name" VARCHAR(300) NOT NULL,
    "sku" VARCHAR(80),
    "packSize" VARCHAR(60),
    "packUnit" VARCHAR(24),
    "strength" VARCHAR(120),
    "sellPriceBdt" DECIMAL(12,2),
    "stockStatus" VARCHAR(24),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductSource" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "siteName" VARCHAR(120) NOT NULL,
    "url" VARCHAR(600) NOT NULL,
    "sourceProductId" VARCHAR(120),
    "priceBdt" DECIMAL(12,2),
    "origPriceBdt" DECIMAL(12,2),
    "availability" VARCHAR(40),
    "lastSeenAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductPrice" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "priceBdt" DECIMAL(12,2) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogProductPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductImage" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "variantId" TEXT,
    "sourceUrl" VARCHAR(1000) NOT NULL,
    "storageStatus" VARCHAR(16) NOT NULL DEFAULT 'SOURCE_ONLY',
    "r2Key" VARCHAR(300),
    "publicUrl" VARCHAR(1000),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isCover" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogProductImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogProductAudit" (
    "id" TEXT NOT NULL,
    "productId" TEXT,
    "entity" VARCHAR(24) NOT NULL,
    "entityId" VARCHAR(64),
    "action" VARCHAR(24) NOT NULL,
    "changes" JSONB,
    "actorId" VARCHAR(64),
    "actorEmail" VARCHAR(200),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CatalogProductAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CatalogBrand" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "nameKey" VARCHAR(200) NOT NULL,
    "nameBn" VARCHAR(200),
    "website" VARCHAR(300),
    "logoUrl" VARCHAR(1000),
    "notes" VARCHAR(1000),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CatalogBrand_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "type" "OrganizationType" NOT NULL,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'PENDING',
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "shortName" TEXT,
    "registrationNo" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "address" TEXT,
    "vetCompanyId" TEXT,
    "catalogCompanyId" TEXT,
    "semenProviderId" TEXT,
    "featureFlags" JSONB NOT NULL DEFAULT '{}',
    "maxMembers" INTEGER NOT NULL DEFAULT 5,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "suspendedAt" TIMESTAMP(3),
    "suspendReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationMember" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "orgRole" "OrgMemberRole" NOT NULL,
    "extraPermissions" TEXT[],
    "deniedPermissions" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "invitedById" TEXT,
    "invitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationInvite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "orgRole" "OrgMemberRole" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "invitedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrgLoginChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" VARCHAR(12) NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrgLoginChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataAccessGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "dataset" VARCHAR(40) NOT NULL,
    "level" "DataGrantLevel" NOT NULL,
    "caseRef" VARCHAR(64),
    "legalBasis" TEXT NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "approvedById" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "revokeReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DataAccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAuditEvent" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT NOT NULL,
    "actorRole" VARCHAR(24) NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "targetType" VARCHAR(40) NOT NULL,
    "targetId" TEXT,
    "organizationId" TEXT,
    "reason" TEXT,
    "beforeJson" JSONB,
    "afterJson" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "requestId" TEXT,

    CONSTRAINT "AdminAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortalAccessEvent" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "dataset" VARCHAR(40) NOT NULL,
    "filtersJson" JSONB,
    "rowCount" INTEGER,
    "grantId" TEXT,
    "caseRef" VARCHAR(64),
    "ipAddress" TEXT,
    "requestId" TEXT,

    CONSTRAINT "PortalAccessEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiseaseCatalog" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "nameBn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "speciesGroups" TEXT[],
    "isNotifiable" BOOLEAN NOT NULL DEFAULT false,
    "category" VARCHAR(24) NOT NULL DEFAULT 'OTHER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiseaseCatalog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnmatchedTerm" (
    "id" TEXT NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "normalizedText" VARCHAR(160) NOT NULL,
    "sampleText" VARCHAR(160) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" VARCHAR(20) NOT NULL DEFAULT 'NEW',
    "mappedToId" TEXT,
    "note" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "UnmatchedTerm_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenBull" (
    "id" TEXT NOT NULL,
    "semenProviderId" TEXT NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "name" TEXT,
    "breedId" TEXT,
    "birthDate" TIMESTAMP(3),
    "pedigreeJson" JSONB,
    "healthCertFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "nationalRegistrationNo" VARCHAR(96),
    "ownBullId" VARCHAR(96),
    "breedMixJson" JSONB,
    "sireId" VARCHAR(96),
    "sireBreed" VARCHAR(96),
    "damId" VARCHAR(96),
    "grandsireId" VARCHAR(96),
    "damDailyMilkLitres" DOUBLE PRECISION,
    "damTotalMilkLitres" DOUBLE PRECISION,
    "certificationDate" TIMESTAMP(3),
    "certifyingBody" VARCHAR(16),
    "catalogOrigin" VARCHAR(32),
    "provenanceJson" JSONB,
    "mediaRightsStatus" VARCHAR(40),
    "needsHumanReview" BOOLEAN NOT NULL DEFAULT false,
    "status" "SemenBullStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenBull_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenBatch" (
    "id" TEXT NOT NULL,
    "semenProviderId" TEXT NOT NULL,
    "bullId" TEXT,
    "batchNo" VARCHAR(64) NOT NULL,
    "producedOn" TIMESTAMP(3),
    "expiresOn" TIMESTAMP(3),
    "strawsTotal" INTEGER,
    "strawsAvailable" INTEGER,
    "lowStockThreshold" INTEGER,
    "lastLowStockAlertAt" TIMESTAMP(3),
    "motilityPostThaw" DOUBLE PRECISION,
    "storageNote" TEXT,
    "status" "SemenBatchStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "origin" VARCHAR(24) NOT NULL DEFAULT 'COMPANY',
    "reportedByUserId" TEXT,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "rejectReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SemenBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenStockMovement" (
    "id" TEXT NOT NULL,
    "inventoryId" TEXT,
    "batchId" TEXT,
    "type" "SemenStockMovementType" NOT NULL,
    "quantityDelta" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" VARCHAR(32) NOT NULL,
    "referenceType" VARCHAR(48),
    "referenceId" VARCHAR(96),
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SemenStockMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenStockAlert" (
    "id" TEXT NOT NULL,
    "kind" "SemenStockAlertKind" NOT NULL,
    "targetUserId" TEXT,
    "organizationId" TEXT,
    "subject" VARCHAR(160) NOT NULL,
    "state" "SemenStockAlertState" NOT NULL DEFAULT 'OPEN',
    "dedupeKey" VARCHAR(192) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "SemenStockAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SemenChangeRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "targetType" "SemenChangeTargetType" NOT NULL,
    "targetId" VARCHAR(96) NOT NULL,
    "proposedJson" JSONB NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "SemenChangeRequestStatus" NOT NULL DEFAULT 'PENDING',
    "reviewedById" TEXT,
    "reviewNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "reviewedAt" TIMESTAMP(3),

    CONSTRAINT "SemenChangeRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiPregnancyCheck" (
    "id" TEXT NOT NULL,
    "aiServiceRecordId" TEXT NOT NULL,
    "checkedOn" TIMESTAMP(3) NOT NULL,
    "result" VARCHAR(16) NOT NULL,
    "checkedBy" VARCHAR(16) NOT NULL,
    "note" TEXT,
    "recordedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiPregnancyCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AggMedicineUsage" (
    "id" TEXT NOT NULL,
    "periodMonth" VARCHAR(7) NOT NULL,
    "upazilaKey" VARCHAR(64) NOT NULL,
    "speciesGroup" VARCHAR(24) NOT NULL,
    "brandId" VARCHAR(64) NOT NULL,
    "isCatalog" BOOLEAN NOT NULL,
    "prescriptionCount" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AggMedicineUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AggSemenUsage" (
    "id" TEXT NOT NULL,
    "periodMonth" VARCHAR(7) NOT NULL,
    "upazilaKey" VARCHAR(64) NOT NULL,
    "breedKey" VARCHAR(64) NOT NULL,
    "providerId" VARCHAR(64) NOT NULL,
    "bullId" VARCHAR(64) NOT NULL,
    "verifiedServiceCount" INTEGER NOT NULL,
    "pendingServiceCount" INTEGER NOT NULL,
    "confirmedPregnancyCount" INTEGER NOT NULL,
    "notPregnantCount" INTEGER NOT NULL,
    "unknownResultCount" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AggSemenUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AggDiseaseDx" (
    "id" TEXT NOT NULL,
    "weekStart" VARCHAR(10) NOT NULL,
    "upazilaKey" VARCHAR(64) NOT NULL,
    "speciesGroup" VARCHAR(24) NOT NULL,
    "diseaseCode" VARCHAR(40) NOT NULL,
    "certainty" VARCHAR(12) NOT NULL,
    "isCatalog" BOOLEAN NOT NULL,
    "caseCount" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AggDiseaseDx_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CouncilRegistryEntry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "licenseNumber" VARCHAR(64) NOT NULL,
    "submittedName" VARCHAR(160),
    "matchedDoctorId" TEXT,
    "matchStatus" VARCHAR(16) NOT NULL DEFAULT 'NOT_FOUND',
    "recommendedStatus" VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "submittedById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CouncilRegistryEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CouncilCase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "doctorId" TEXT,
    "licenseNumber" VARCHAR(64),
    "status" VARCHAR(24) NOT NULL DEFAULT 'OPEN',
    "recommendation" VARCHAR(24),
    "noticeText" TEXT,
    "responseText" TEXT,
    "decisionNote" TEXT,
    "createdById" TEXT NOT NULL,
    "reviewedById" TEXT,
    "enforcedById" TEXT,
    "enforcedAt" TIMESTAMP(3),
    "enforcementOutcome" VARCHAR(32),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CouncilCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

-- CreateIndex
CREATE INDEX "User_role_idx" ON "User"("role");

-- CreateIndex
CREATE INDEX "User_status_idx" ON "User"("status");

-- CreateIndex
CREATE INDEX "User_role_status_idx" ON "User"("role", "status");

-- CreateIndex
CREATE INDEX "user_devices_userId_idx" ON "user_devices"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "user_devices_userId_deviceKey_key" ON "user_devices"("userId", "deviceKey");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_sidHash_key" ON "user_sessions"("sidHash");

-- CreateIndex
CREATE INDEX "user_sessions_organizationId_status_idx" ON "user_sessions"("organizationId", "status");

-- CreateIndex
CREATE INDEX "user_sessions_userId_channel_idx" ON "user_sessions"("userId", "channel");

-- CreateIndex
CREATE INDEX "user_sessions_userId_status_idx" ON "user_sessions"("userId", "status");

-- CreateIndex
CREATE INDEX "user_sessions_expiresAt_idx" ON "user_sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE INDEX "refresh_tokens_sessionId_idx" ON "refresh_tokens"("sessionId");

-- CreateIndex
CREATE INDEX "refresh_tokens_expiresAt_idx" ON "refresh_tokens"("expiresAt");

-- CreateIndex
CREATE INDEX "refresh_tokens_revoked_idx" ON "refresh_tokens"("revoked");

-- CreateIndex
CREATE UNIQUE INDEX "AdminProfile_userId_key" ON "AdminProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorProfile_userId_key" ON "DoctorProfile"("userId");

-- CreateIndex
CREATE INDEX "DoctorProfile_providerStatus_idx" ON "DoctorProfile"("providerStatus");

-- CreateIndex
CREATE INDEX "DoctorProfile_providerStatus_acceptsOnlineConsultation_idx" ON "DoctorProfile"("providerStatus", "acceptsOnlineConsultation");

-- CreateIndex
CREATE INDEX "DoctorProfile_providerStatus_acceptsEmergency_idx" ON "DoctorProfile"("providerStatus", "acceptsEmergency");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianProfile_userId_key" ON "AiTechnicianProfile"("userId");

-- CreateIndex
CREATE INDEX "AiTechnicianProfile_providerStatus_idx" ON "AiTechnicianProfile"("providerStatus");

-- CreateIndex
CREATE INDEX "AiTechnicianProfile_status_idx" ON "AiTechnicianProfile"("status");

-- CreateIndex
CREATE INDEX "AiTechnicianProfile_reviewedById_idx" ON "AiTechnicianProfile"("reviewedById");

-- CreateIndex
CREATE INDEX "AiTechnicianProfile_districtId_idx" ON "AiTechnicianProfile"("districtId");

-- CreateIndex
CREATE INDEX "AiTechnicianProfile_upazilaId_idx" ON "AiTechnicianProfile"("upazilaId");

-- CreateIndex
CREATE INDEX "AiTechnicianProfile_unionId_idx" ON "AiTechnicianProfile"("unionId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerProfile_userId_key" ON "CustomerProfile"("userId");

-- CreateIndex
CREATE INDEX "CustomerProfile_primaryVillageId_idx" ON "CustomerProfile"("primaryVillageId");

-- CreateIndex
CREATE UNIQUE INDEX "MobileOtpChallenge_normalizedPhone_key" ON "MobileOtpChallenge"("normalizedPhone");

-- CreateIndex
CREATE INDEX "MobileOtpChallenge_expiresAt_idx" ON "MobileOtpChallenge"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Division_slug_key" ON "Division"("slug");

-- CreateIndex
CREATE INDEX "Division_isActive_idx" ON "Division"("isActive");

-- CreateIndex
CREATE INDEX "Division_nameBn_idx" ON "Division"("nameBn");

-- CreateIndex
CREATE INDEX "Division_nameEn_idx" ON "Division"("nameEn");

-- CreateIndex
CREATE INDEX "Division_code_idx" ON "Division"("code");

-- CreateIndex
CREATE UNIQUE INDEX "District_slug_key" ON "District"("slug");

-- CreateIndex
CREATE INDEX "District_divisionId_idx" ON "District"("divisionId");

-- CreateIndex
CREATE INDEX "District_isActive_idx" ON "District"("isActive");

-- CreateIndex
CREATE INDEX "District_divisionId_code_idx" ON "District"("divisionId", "code");

-- CreateIndex
CREATE INDEX "District_divisionId_nameBn_idx" ON "District"("divisionId", "nameBn");

-- CreateIndex
CREATE INDEX "District_divisionId_nameEn_idx" ON "District"("divisionId", "nameEn");

-- CreateIndex
CREATE UNIQUE INDEX "Upazila_slug_key" ON "Upazila"("slug");

-- CreateIndex
CREATE INDEX "Upazila_districtId_idx" ON "Upazila"("districtId");

-- CreateIndex
CREATE INDEX "Upazila_isActive_idx" ON "Upazila"("isActive");

-- CreateIndex
CREATE INDEX "Upazila_districtId_code_idx" ON "Upazila"("districtId", "code");

-- CreateIndex
CREATE INDEX "Upazila_districtId_nameBn_idx" ON "Upazila"("districtId", "nameBn");

-- CreateIndex
CREATE INDEX "Upazila_districtId_nameEn_idx" ON "Upazila"("districtId", "nameEn");

-- CreateIndex
CREATE UNIQUE INDEX "Union_slug_key" ON "Union"("slug");

-- CreateIndex
CREATE INDEX "Union_upazilaId_idx" ON "Union"("upazilaId");

-- CreateIndex
CREATE INDEX "Union_isActive_idx" ON "Union"("isActive");

-- CreateIndex
CREATE INDEX "Union_upazilaId_code_idx" ON "Union"("upazilaId", "code");

-- CreateIndex
CREATE INDEX "Union_upazilaId_nameBn_idx" ON "Union"("upazilaId", "nameBn");

-- CreateIndex
CREATE INDEX "Union_upazilaId_nameEn_idx" ON "Union"("upazilaId", "nameEn");

-- CreateIndex
CREATE UNIQUE INDEX "Village_slug_key" ON "Village"("slug");

-- CreateIndex
CREATE INDEX "Village_unionId_idx" ON "Village"("unionId");

-- CreateIndex
CREATE INDEX "Village_unionId_nameBn_idx" ON "Village"("unionId", "nameBn");

-- CreateIndex
CREATE INDEX "Village_unionId_nameEn_idx" ON "Village"("unionId", "nameEn");

-- CreateIndex
CREATE INDEX "Village_isActive_idx" ON "Village"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Area_slug_key" ON "Area"("slug");

-- CreateIndex
CREATE INDEX "Area_parentId_idx" ON "Area"("parentId");

-- CreateIndex
CREATE INDEX "Area_type_idx" ON "Area"("type");

-- CreateIndex
CREATE INDEX "Area_isActive_idx" ON "Area"("isActive");

-- CreateIndex
CREATE INDEX "Area_parentId_type_idx" ON "Area"("parentId", "type");

-- CreateIndex
CREATE INDEX "DoctorServiceArea_villageId_idx" ON "DoctorServiceArea"("villageId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorServiceArea_doctorId_villageId_key" ON "DoctorServiceArea"("doctorId", "villageId");

-- CreateIndex
CREATE INDEX "AiTechnicianServiceArea_villageId_idx" ON "AiTechnicianServiceArea"("villageId");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianServiceArea_aiTechnicianId_villageId_key" ON "AiTechnicianServiceArea"("aiTechnicianId", "villageId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCategory_slug_key" ON "ServiceCategory"("slug");

-- CreateIndex
CREATE INDEX "DoctorProfileArea_areaId_idx" ON "DoctorProfileArea"("areaId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorProfileArea_doctorId_areaId_key" ON "DoctorProfileArea"("doctorId", "areaId");

-- CreateIndex
CREATE INDEX "AiTechnicianProfileArea_areaId_idx" ON "AiTechnicianProfileArea"("areaId");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianProfileArea_aiTechnicianId_areaId_key" ON "AiTechnicianProfileArea"("aiTechnicianId", "areaId");

-- CreateIndex
CREATE INDEX "DoctorProfileServiceCategory_serviceCategoryId_idx" ON "DoctorProfileServiceCategory"("serviceCategoryId");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorProfileServiceCategory_doctorId_serviceCategoryId_key" ON "DoctorProfileServiceCategory"("doctorId", "serviceCategoryId");

-- CreateIndex
CREATE INDEX "AiTechnicianProfileServiceCategory_serviceCategoryId_idx" ON "AiTechnicianProfileServiceCategory"("serviceCategoryId");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianProfileServiceCategory_aiTechnicianId_serviceCa_key" ON "AiTechnicianProfileServiceCategory"("aiTechnicianId", "serviceCategoryId");

-- CreateIndex
CREATE INDEX "AiTechnicianDivisionServiceArea_aiTechnicianId_idx" ON "AiTechnicianDivisionServiceArea"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "AiTechnicianDivisionServiceArea_district_upazila_idx" ON "AiTechnicianDivisionServiceArea"("district", "upazila");

-- CreateIndex
CREATE INDEX "AiTechnicianDivisionServiceArea_districtId_idx" ON "AiTechnicianDivisionServiceArea"("districtId");

-- CreateIndex
CREATE INDEX "AiTechnicianDivisionServiceArea_upazilaId_idx" ON "AiTechnicianDivisionServiceArea"("upazilaId");

-- CreateIndex
CREATE INDEX "AiTechnicianDivisionServiceArea_unionId_idx" ON "AiTechnicianDivisionServiceArea"("unionId");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianDocument_uploadedFileId_key" ON "AiTechnicianDocument"("uploadedFileId");

-- CreateIndex
CREATE INDEX "AiTechnicianDocument_aiTechnicianId_idx" ON "AiTechnicianDocument"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "AiTechnicianDocument_type_idx" ON "AiTechnicianDocument"("type");

-- CreateIndex
CREATE UNIQUE INDEX "UploadedFile_storageKey_key" ON "UploadedFile"("storageKey");

-- CreateIndex
CREATE INDEX "UploadedFile_ownerUserId_idx" ON "UploadedFile"("ownerUserId");

-- CreateIndex
CREATE INDEX "UploadedFile_status_idx" ON "UploadedFile"("status");

-- CreateIndex
CREATE INDEX "UploadedFile_fileCategory_idx" ON "UploadedFile"("fileCategory");

-- CreateIndex
CREATE UNIQUE INDEX "SemenProvider_slug_key" ON "SemenProvider"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "SemenProvider_logoUploadedFileId_key" ON "SemenProvider"("logoUploadedFileId");

-- CreateIndex
CREATE INDEX "SemenProvider_isActive_idx" ON "SemenProvider"("isActive");

-- CreateIndex
CREATE INDEX "SemenProvider_sortOrder_idx" ON "SemenProvider"("sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "LivestockBreed_slug_key" ON "LivestockBreed"("slug");

-- CreateIndex
CREATE INDEX "LivestockBreed_animalType_idx" ON "LivestockBreed"("animalType");

-- CreateIndex
CREATE INDEX "LivestockBreed_isActive_idx" ON "LivestockBreed"("isActive");

-- CreateIndex
CREATE INDEX "SemenServiceTemplate_semenProviderId_idx" ON "SemenServiceTemplate"("semenProviderId");

-- CreateIndex
CREATE INDEX "SemenServiceTemplate_animalType_idx" ON "SemenServiceTemplate"("animalType");

-- CreateIndex
CREATE INDEX "SemenServiceTemplate_approvalStatus_isActive_idx" ON "SemenServiceTemplate"("approvalStatus", "isActive");

-- CreateIndex
CREATE INDEX "SemenServiceTemplateBreedMix_breedId_idx" ON "SemenServiceTemplateBreedMix"("breedId");

-- CreateIndex
CREATE UNIQUE INDEX "SemenServiceTemplateBreedMix_templateId_breedId_key" ON "SemenServiceTemplateBreedMix"("templateId", "breedId");

-- CreateIndex
CREATE UNIQUE INDEX "SemenServiceTemplateMedia_uploadedFileId_key" ON "SemenServiceTemplateMedia"("uploadedFileId");

-- CreateIndex
CREATE INDEX "SemenServiceTemplateMedia_templateId_idx" ON "SemenServiceTemplateMedia"("templateId");

-- CreateIndex
CREATE INDEX "SemenServiceTemplateMedia_sortOrder_idx" ON "SemenServiceTemplateMedia"("sortOrder");

-- CreateIndex
CREATE INDEX "AiTechnicianService_aiTechnicianId_idx" ON "AiTechnicianService"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "AiTechnicianService_status_idx" ON "AiTechnicianService"("status");

-- CreateIndex
CREATE INDEX "AiTechnicianService_animalType_idx" ON "AiTechnicianService"("animalType");

-- CreateIndex
CREATE INDEX "AiTechnicianService_semenServiceTemplateId_idx" ON "AiTechnicianService"("semenServiceTemplateId");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianService_aiTechnicianId_semenServiceTemplateId_key" ON "AiTechnicianService"("aiTechnicianId", "semenServiceTemplateId");

-- CreateIndex
CREATE INDEX "TechnicianSemenInventory_aiTechnicianServiceId_idx" ON "TechnicianSemenInventory"("aiTechnicianServiceId");

-- CreateIndex
CREATE INDEX "TechnicianSemenInventory_isActive_idx" ON "TechnicianSemenInventory"("isActive");

-- CreateIndex
CREATE INDEX "TechnicianSemenInventory_semenBatchId_idx" ON "TechnicianSemenInventory"("semenBatchId");

-- CreateIndex
CREATE UNIQUE INDEX "AiServiceRequest_linkedServiceRequestId_key" ON "AiServiceRequest"("linkedServiceRequestId");

-- CreateIndex
CREATE INDEX "AiServiceRequest_customerUserId_idx" ON "AiServiceRequest"("customerUserId");

-- CreateIndex
CREATE INDEX "AiServiceRequest_technicianProfileId_idx" ON "AiServiceRequest"("technicianProfileId");

-- CreateIndex
CREATE INDEX "AiServiceRequest_status_idx" ON "AiServiceRequest"("status");

-- CreateIndex
CREATE INDEX "AiServiceRequest_createdAt_idx" ON "AiServiceRequest"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiServiceRecord_aiServiceRequestId_key" ON "AiServiceRecord"("aiServiceRequestId");

-- CreateIndex
CREATE INDEX "AiServiceRecord_technicianProfileId_idx" ON "AiServiceRecord"("technicianProfileId");

-- CreateIndex
CREATE INDEX "AiServiceRecord_customerUserId_idx" ON "AiServiceRecord"("customerUserId");

-- CreateIndex
CREATE INDEX "AiServiceRecord_serviceDate_idx" ON "AiServiceRecord"("serviceDate");

-- CreateIndex
CREATE INDEX "AiServiceRecord_semenProviderId_idx" ON "AiServiceRecord"("semenProviderId");

-- CreateIndex
CREATE INDEX "AiServiceRecord_semenBatchId_idx" ON "AiServiceRecord"("semenBatchId");

-- CreateIndex
CREATE UNIQUE INDEX "AiTechnicianReview_aiServiceRequestId_key" ON "AiTechnicianReview"("aiServiceRequestId");

-- CreateIndex
CREATE INDEX "AiTechnicianReview_technicianProfileId_idx" ON "AiTechnicianReview"("technicianProfileId");

-- CreateIndex
CREATE INDEX "AiTechnicianReview_customerUserId_idx" ON "AiTechnicianReview"("customerUserId");

-- CreateIndex
CREATE INDEX "AiTechnicianReview_visibility_idx" ON "AiTechnicianReview"("visibility");

-- CreateIndex
CREATE INDEX "AiTechnicianComplaint_technicianProfileId_idx" ON "AiTechnicianComplaint"("technicianProfileId");

-- CreateIndex
CREATE INDEX "AiTechnicianComplaint_customerUserId_idx" ON "AiTechnicianComplaint"("customerUserId");

-- CreateIndex
CREATE INDEX "AiTechnicianComplaint_status_idx" ON "AiTechnicianComplaint"("status");

-- CreateIndex
CREATE INDEX "AiTechnicianComplaint_aiServiceRequestId_idx" ON "AiTechnicianComplaint"("aiServiceRequestId");

-- CreateIndex
CREATE INDEX "FatteningBatch_customerId_farmId_status_idx" ON "FatteningBatch"("customerId", "farmId", "status");

-- CreateIndex
CREATE INDEX "FatteningBatch_customerId_status_updatedAt_idx" ON "FatteningBatch"("customerId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "BatchFeedPlan_batchId_key" ON "BatchFeedPlan"("batchId");

-- CreateIndex
CREATE INDEX "BatchFeedPlan_customerId_idx" ON "BatchFeedPlan"("customerId");

-- CreateIndex
CREATE INDEX "WeightRecord_customerId_batchId_recordedOn_idx" ON "WeightRecord"("customerId", "batchId", "recordedOn");

-- CreateIndex
CREATE INDEX "WeightRecord_animalId_batchId_recordedAt_idx" ON "WeightRecord"("animalId", "batchId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WeightRecord_batchId_animalId_recordedOn_key" ON "WeightRecord"("batchId", "animalId", "recordedOn");

-- CreateIndex
CREATE INDEX "FatteningBatchAnimal_batchId_idx" ON "FatteningBatchAnimal"("batchId");

-- CreateIndex
CREATE INDEX "FatteningBatchAnimal_animalId_idx" ON "FatteningBatchAnimal"("animalId");

-- CreateIndex
CREATE UNIQUE INDEX "FatteningBatchAnimal_batchId_animalId_key" ON "FatteningBatchAnimal"("batchId", "animalId");

-- CreateIndex
CREATE UNIQUE INDEX "FatteningBatchRoi_batchId_key" ON "FatteningBatchRoi"("batchId");

-- CreateIndex
CREATE INDEX "FatteningBatchRoi_customerId_idx" ON "FatteningBatchRoi"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceRequest_leadId_key" ON "ServiceRequest"("leadId");

-- CreateIndex
CREATE INDEX "ServiceRequest_status_idx" ON "ServiceRequest"("status");

-- CreateIndex
CREATE INDEX "ServiceRequest_priority_idx" ON "ServiceRequest"("priority");

-- CreateIndex
CREATE INDEX "ServiceRequest_customerId_idx" ON "ServiceRequest"("customerId");

-- CreateIndex
CREATE INDEX "ServiceRequest_animalId_idx" ON "ServiceRequest"("animalId");

-- CreateIndex
CREATE INDEX "ServiceRequest_assignedDoctorId_status_idx" ON "ServiceRequest"("assignedDoctorId", "status");

-- CreateIndex
CREATE INDEX "ServiceRequest_assignedAiTechnicianId_status_idx" ON "ServiceRequest"("assignedAiTechnicianId", "status");

-- CreateIndex
CREATE INDEX "ServiceRequest_requestType_status_idx" ON "ServiceRequest"("requestType", "status");

-- CreateIndex
CREATE INDEX "ServiceRequest_areaId_serviceCategoryId_idx" ON "ServiceRequest"("areaId", "serviceCategoryId");

-- CreateIndex
CREATE INDEX "ServiceRequest_villageId_idx" ON "ServiceRequest"("villageId");

-- CreateIndex
CREATE INDEX "ServiceRequest_offeringId_idx" ON "ServiceRequest"("offeringId");

-- CreateIndex
CREATE INDEX "ServiceRequest_deliveryMode_status_idx" ON "ServiceRequest"("deliveryMode", "status");

-- CreateIndex
CREATE INDEX "ServiceRequest_confirmDeadlineAt_idx" ON "ServiceRequest"("confirmDeadlineAt");

-- CreateIndex
CREATE INDEX "ServiceRequest_parentRequestId_idx" ON "ServiceRequest"("parentRequestId");

-- CreateIndex
CREATE INDEX "TreatmentRecord_serviceRequestId_idx" ON "TreatmentRecord"("serviceRequestId");

-- CreateIndex
CREATE INDEX "TreatmentRecord_doctorId_idx" ON "TreatmentRecord"("doctorId");

-- CreateIndex
CREATE INDEX "TreatmentRecord_aiTechnicianId_idx" ON "TreatmentRecord"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "TreatmentRecord_status_idx" ON "TreatmentRecord"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TreatmentWorkflow_serviceRequestId_key" ON "TreatmentWorkflow"("serviceRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "TreatmentWorkflow_treatmentCaseId_key" ON "TreatmentWorkflow"("treatmentCaseId");

-- CreateIndex
CREATE INDEX "TreatmentWorkflow_doctorId_idx" ON "TreatmentWorkflow"("doctorId");

-- CreateIndex
CREATE INDEX "TreatmentWorkflow_status_idx" ON "TreatmentWorkflow"("status");

-- CreateIndex
CREATE INDEX "TreatmentConsultation_serviceRequestId_idx" ON "TreatmentConsultation"("serviceRequestId");

-- CreateIndex
CREATE INDEX "TreatmentConsultation_workflowId_idx" ON "TreatmentConsultation"("workflowId");

-- CreateIndex
CREATE INDEX "TreatmentConsultation_doctorId_idx" ON "TreatmentConsultation"("doctorId");

-- CreateIndex
CREATE INDEX "TreatmentFollowup_serviceRequestId_idx" ON "TreatmentFollowup"("serviceRequestId");

-- CreateIndex
CREATE INDEX "TreatmentFollowup_workflowId_idx" ON "TreatmentFollowup"("workflowId");

-- CreateIndex
CREATE INDEX "TreatmentFollowup_doctorId_idx" ON "TreatmentFollowup"("doctorId");

-- CreateIndex
CREATE INDEX "TreatmentFollowup_status_idx" ON "TreatmentFollowup"("status");

-- CreateIndex
CREATE INDEX "TreatmentNote_serviceRequestId_idx" ON "TreatmentNote"("serviceRequestId");

-- CreateIndex
CREATE INDEX "TreatmentNote_workflowId_idx" ON "TreatmentNote"("workflowId");

-- CreateIndex
CREATE INDEX "TreatmentNote_authorDoctorId_idx" ON "TreatmentNote"("authorDoctorId");

-- CreateIndex
CREATE INDEX "TreatmentNote_noteType_idx" ON "TreatmentNote"("noteType");

-- CreateIndex
CREATE INDEX "AiAssistantSession_userId_idx" ON "AiAssistantSession"("userId");

-- CreateIndex
CREATE INDEX "AiAssistantSession_caseId_idx" ON "AiAssistantSession"("caseId");

-- CreateIndex
CREATE INDEX "AiAssistantSession_status_idx" ON "AiAssistantSession"("status");

-- CreateIndex
CREATE INDEX "AiAssistantMessage_sessionId_createdAt_idx" ON "AiAssistantMessage"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "AiAssistantMemory_userId_idx" ON "AiAssistantMemory"("userId");

-- CreateIndex
CREATE INDEX "AiAssistantMemory_expiresAt_idx" ON "AiAssistantMemory"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiAssistantMemory_userId_kind_key_key" ON "AiAssistantMemory"("userId", "kind", "key");

-- CreateIndex
CREATE INDEX "AiTriageRecord_userId_idx" ON "AiTriageRecord"("userId");

-- CreateIndex
CREATE INDEX "AiTriageRecord_caseId_idx" ON "AiTriageRecord"("caseId");

-- CreateIndex
CREATE INDEX "AiTriageRecord_riskBucket_idx" ON "AiTriageRecord"("riskBucket");

-- CreateIndex
CREATE INDEX "AiEscalationRecord_userId_idx" ON "AiEscalationRecord"("userId");

-- CreateIndex
CREATE INDEX "AiEscalationRecord_caseId_idx" ON "AiEscalationRecord"("caseId");

-- CreateIndex
CREATE INDEX "AiEscalationRecord_status_idx" ON "AiEscalationRecord"("status");

-- CreateIndex
CREATE INDEX "AiSafetyAuditLog_sessionId_idx" ON "AiSafetyAuditLog"("sessionId");

-- CreateIndex
CREATE INDEX "AiSafetyAuditLog_userId_idx" ON "AiSafetyAuditLog"("userId");

-- CreateIndex
CREATE INDEX "AiSafetyAuditLog_action_idx" ON "AiSafetyAuditLog"("action");

-- CreateIndex
CREATE INDEX "AiGovernanceStateHistory_stateId_createdAt_idx" ON "AiGovernanceStateHistory"("stateId", "createdAt");

-- CreateIndex
CREATE INDEX "AiGovernanceStateHistory_actorId_createdAt_idx" ON "AiGovernanceStateHistory"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "AiGovernanceStateHistory_changeKind_createdAt_idx" ON "AiGovernanceStateHistory"("changeKind", "createdAt");

-- CreateIndex
CREATE INDEX "VoiceSession_userId_idx" ON "VoiceSession"("userId");

-- CreateIndex
CREATE INDEX "VoiceSession_caseId_idx" ON "VoiceSession"("caseId");

-- CreateIndex
CREATE INDEX "VoiceSession_status_idx" ON "VoiceSession"("status");

-- CreateIndex
CREATE INDEX "VoiceTranscript_sessionId_createdAt_idx" ON "VoiceTranscript"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "VoiceNavigationEvent_sessionId_idx" ON "VoiceNavigationEvent"("sessionId");

-- CreateIndex
CREATE INDEX "VoiceNavigationEvent_action_idx" ON "VoiceNavigationEvent"("action");

-- CreateIndex
CREATE INDEX "OfflineSyncSession_userId_idx" ON "OfflineSyncSession"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OfflineSyncSession_userId_deviceId_key" ON "OfflineSyncSession"("userId", "deviceId");

-- CreateIndex
CREATE INDEX "OfflineSyncItem_userId_status_idx" ON "OfflineSyncItem"("userId", "status");

-- CreateIndex
CREATE INDEX "OfflineSyncItem_userId_clientSequence_idx" ON "OfflineSyncItem"("userId", "clientSequence");

-- CreateIndex
CREATE INDEX "OfflineSyncItem_nextRetryAt_idx" ON "OfflineSyncItem"("nextRetryAt");

-- CreateIndex
CREATE INDEX "OfflineSyncItem_sessionId_idx" ON "OfflineSyncItem"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "OfflineSyncItem_userId_idempotencyKey_key" ON "OfflineSyncItem"("userId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "OfflineLeadDraft_userId_status_idx" ON "OfflineLeadDraft"("userId", "status");

-- CreateIndex
CREATE INDEX "OfflineLeadDraft_syncItemId_idx" ON "OfflineLeadDraft"("syncItemId");

-- CreateIndex
CREATE UNIQUE INDEX "OfflineLeadDraft_userId_clientLeadId_key" ON "OfflineLeadDraft"("userId", "clientLeadId");

-- CreateIndex
CREATE INDEX "OfflineConflictRecord_userId_idx" ON "OfflineConflictRecord"("userId");

-- CreateIndex
CREATE INDEX "OfflineConflictRecord_syncItemId_idx" ON "OfflineConflictRecord"("syncItemId");

-- CreateIndex
CREATE INDEX "ServiceRequestTimelineEvent_serviceRequestId_createdAt_idx" ON "ServiceRequestTimelineEvent"("serviceRequestId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_serviceRequestId_key" ON "Lead"("serviceRequestId");

-- CreateIndex
CREATE INDEX "Lead_phone_idx" ON "Lead"("phone");

-- CreateIndex
CREATE INDEX "Lead_status_idx" ON "Lead"("status");

-- CreateIndex
CREATE INDEX "Lead_assignedAdminId_idx" ON "Lead"("assignedAdminId");

-- CreateIndex
CREATE INDEX "LeadActivity_leadId_idx" ON "LeadActivity"("leadId");

-- CreateIndex
CREATE INDEX "Prescription_serviceRequestId_idx" ON "Prescription"("serviceRequestId");

-- CreateIndex
CREATE INDEX "Prescription_doctorId_idx" ON "Prescription"("doctorId");

-- CreateIndex
CREATE INDEX "Prescription_aiTechnicianId_idx" ON "Prescription"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "PrescriptionItem_prescriptionId_idx" ON "PrescriptionItem"("prescriptionId");

-- CreateIndex
CREATE INDEX "BillingRecord_customerId_idx" ON "BillingRecord"("customerId");

-- CreateIndex
CREATE INDEX "BillingRecord_doctorId_idx" ON "BillingRecord"("doctorId");

-- CreateIndex
CREATE INDEX "BillingRecord_aiTechnicianId_idx" ON "BillingRecord"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "BillingRecord_status_idx" ON "BillingRecord"("status");

-- CreateIndex
CREATE INDEX "PaymentRecord_billingRecordId_idx" ON "PaymentRecord"("billingRecordId");

-- CreateIndex
CREATE INDEX "PaymentRecord_serviceRequestId_idx" ON "PaymentRecord"("serviceRequestId");

-- CreateIndex
CREATE INDEX "PaymentRecord_status_idx" ON "PaymentRecord"("status");

-- CreateIndex
CREATE INDEX "PaymentRecord_externalId_idx" ON "PaymentRecord"("externalId");

-- CreateIndex
CREATE INDEX "Review_customerId_serviceRequestId_idx" ON "Review"("customerId", "serviceRequestId");

-- CreateIndex
CREATE INDEX "Review_doctorId_idx" ON "Review"("doctorId");

-- CreateIndex
CREATE INDEX "Review_aiTechnicianId_idx" ON "Review"("aiTechnicianId");

-- CreateIndex
CREATE INDEX "Review_status_idx" ON "Review"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ContentCategory_slug_key" ON "ContentCategory"("slug");

-- CreateIndex
CREATE INDEX "ContentCategory_isActive_sortOrder_idx" ON "ContentCategory"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ContentPost_slug_key" ON "ContentPost"("slug");

-- CreateIndex
CREATE INDEX "ContentPost_approvalStatus_idx" ON "ContentPost"("approvalStatus");

-- CreateIndex
CREATE INDEX "ContentPost_authorId_idx" ON "ContentPost"("authorId");

-- CreateIndex
CREATE INDEX "ContentPost_categoryId_idx" ON "ContentPost"("categoryId");

-- CreateIndex
CREATE INDEX "ContentPost_isPublished_publishedAt_idx" ON "ContentPost"("isPublished", "publishedAt");

-- CreateIndex
CREATE INDEX "Complaint_status_idx" ON "Complaint"("status");

-- CreateIndex
CREATE INDEX "Complaint_customerId_idx" ON "Complaint"("customerId");

-- CreateIndex
CREATE INDEX "Complaint_adminAssigneeId_idx" ON "Complaint"("adminAssigneeId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");

-- CreateIndex
CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_type_idx" ON "Notification"("type");

-- CreateIndex
CREATE INDEX "LegalConsentEvent_userId_createdAt_idx" ON "LegalConsentEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "LegalConsentEvent_consentType_createdAt_idx" ON "LegalConsentEvent"("consentType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceInstance_publishedAiTechnicianServiceId_key" ON "ServiceInstance"("publishedAiTechnicianServiceId");

-- CreateIndex
CREATE INDEX "ServiceInstance_status_submittedAt_idx" ON "ServiceInstance"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "ServiceInstance_tenantId_deploymentBranch_idx" ON "ServiceInstance"("tenantId", "deploymentBranch");

-- CreateIndex
CREATE INDEX "ServiceInstance_deploymentBranch_idx" ON "ServiceInstance"("deploymentBranch");

-- CreateIndex
CREATE INDEX "ServiceInstance_deletedAt_idx" ON "ServiceInstance"("deletedAt");

-- CreateIndex
CREATE INDEX "ServiceInstance_payloadFingerprint_idx" ON "ServiceInstance"("payloadFingerprint");

-- CreateIndex
CREATE INDEX "ServiceInstance_semenServiceTemplateId_idx" ON "ServiceInstance"("semenServiceTemplateId");

-- CreateIndex
CREATE INDEX "ServiceInstance_aiTechnicianProfileId_semenServiceTemplateId_id" ON "ServiceInstance"("aiTechnicianProfileId", "semenServiceTemplateId");

-- CreateIndex
CREATE INDEX "ServiceInstanceMedia_serviceInstanceId_idx" ON "ServiceInstanceMedia"("serviceInstanceId");

-- CreateIndex
CREATE INDEX "ServiceInstanceMedia_sortOrder_idx" ON "ServiceInstanceMedia"("sortOrder");

-- CreateIndex
CREATE INDEX "ServiceInstanceMedia_uploadedFileId_idx" ON "ServiceInstanceMedia"("uploadedFileId");

-- CreateIndex
CREATE INDEX "ServiceInstanceStatusLog_serviceInstanceId_createdAt_idx" ON "ServiceInstanceStatusLog"("serviceInstanceId", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceInstanceStatusLog_actorUserId_idx" ON "ServiceInstanceStatusLog"("actorUserId");

-- CreateIndex
CREATE INDEX "ServiceInstanceReview_serviceInstanceId_createdAt_idx" ON "ServiceInstanceReview"("serviceInstanceId", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceInstanceReview_reviewerUserId_idx" ON "ServiceInstanceReview"("reviewerUserId");

-- CreateIndex
CREATE INDEX "ServiceInstancePublishLog_serviceInstanceId_createdAt_idx" ON "ServiceInstancePublishLog"("serviceInstanceId", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceInstancePublishLog_actorUserId_idx" ON "ServiceInstancePublishLog"("actorUserId");

-- CreateIndex
CREATE INDEX "ServiceInstanceAuditEvent_serviceInstanceId_createdAt_idx" ON "ServiceInstanceAuditEvent"("serviceInstanceId", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceInstanceAuditEvent_actorUserId_idx" ON "ServiceInstanceAuditEvent"("actorUserId");

-- CreateIndex
CREATE INDEX "AuthAuditEvent_userId_createdAt_idx" ON "AuthAuditEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AuthAuditEvent_action_createdAt_idx" ON "AuthAuditEvent"("action", "createdAt");

-- CreateIndex
CREATE INDEX "LegalDocument_documentKey_locale_effectiveAt_idx" ON "LegalDocument"("documentKey", "locale", "effectiveAt");

-- CreateIndex
CREATE INDEX "LegalDocument_tenantId_idx" ON "LegalDocument"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "LegalDocument_documentKey_version_locale_tenantId_key" ON "LegalDocument"("documentKey", "version", "locale", "tenantId");

-- CreateIndex
CREATE INDEX "LegalAcceptanceEvent_userId_documentKey_acceptedAt_idx" ON "LegalAcceptanceEvent"("userId", "documentKey", "acceptedAt");

-- CreateIndex
CREATE INDEX "LegalAcceptanceEvent_legalDocumentId_idx" ON "LegalAcceptanceEvent"("legalDocumentId");

-- CreateIndex
CREATE INDEX "LegalAcceptanceEvent_acceptedAt_idx" ON "LegalAcceptanceEvent"("acceptedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Setting_key_key" ON "Setting"("key");

-- CreateIndex
CREATE INDEX "MilkRecord_customerId_recordedDate_idx" ON "MilkRecord"("customerId", "recordedDate");

-- CreateIndex
CREATE INDEX "MilkRecord_animalId_idx" ON "MilkRecord"("animalId");

-- CreateIndex
CREATE UNIQUE INDEX "MilkRecord_customerId_animalId_recordedDate_session_key" ON "MilkRecord"("customerId", "animalId", "recordedDate", "session");

-- CreateIndex
CREATE UNIQUE INDEX "FeedCatalog_code_key" ON "FeedCatalog"("code");

-- CreateIndex
CREATE INDEX "FeedCatalog_category_isActive_idx" ON "FeedCatalog"("category", "isActive");

-- CreateIndex
CREATE INDEX "FeedCatalog_isActive_sortOrder_idx" ON "FeedCatalog"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "FeedRecord_inventoryTransactionId_key" ON "FeedRecord"("inventoryTransactionId");

-- CreateIndex
CREATE INDEX "FeedRecord_customerId_recordedDate_idx" ON "FeedRecord"("customerId", "recordedDate");

-- CreateIndex
CREATE INDEX "FeedRecord_animalId_idx" ON "FeedRecord"("animalId");

-- CreateIndex
CREATE INDEX "FeedRecord_feedType_idx" ON "FeedRecord"("feedType");

-- CreateIndex
CREATE INDEX "FeedRecord_fatteningBatchId_recordedDate_idx" ON "FeedRecord"("fatteningBatchId", "recordedDate");

-- CreateIndex
CREATE INDEX "FeedRecord_inventoryItemId_idx" ON "FeedRecord"("inventoryItemId");

-- CreateIndex
CREATE INDEX "InventoryItem_customerId_farmRef_inventoryType_isActive_idx" ON "InventoryItem"("customerId", "farmRef", "inventoryType", "isActive");

-- CreateIndex
CREATE INDEX "InventoryItem_customerId_farmRef_deletedAt_idx" ON "InventoryItem"("customerId", "farmRef", "deletedAt");

-- CreateIndex
CREATE INDEX "InventoryItem_feedCatalogId_idx" ON "InventoryItem"("feedCatalogId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryItem_customerId_farmRef_inventoryType_displayName_key" ON "InventoryItem"("customerId", "farmRef", "inventoryType", "displayName");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryBalance_inventoryItemId_key" ON "InventoryBalance"("inventoryItemId");

-- CreateIndex
CREATE INDEX "InventoryTransaction_inventoryItemId_recordedAt_idx" ON "InventoryTransaction"("inventoryItemId", "recordedAt");

-- CreateIndex
CREATE INDEX "InventoryTransaction_customerId_farmRef_inventoryType_idx" ON "InventoryTransaction"("customerId", "farmRef", "inventoryType");

-- CreateIndex
CREATE INDEX "InventoryTransaction_sourceType_sourceId_idx" ON "InventoryTransaction"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "InventoryTransaction_customerId_idempotencyKey_key" ON "InventoryTransaction"("customerId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "InventoryAuditLog_customerId_createdAt_idx" ON "InventoryAuditLog"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "InventoryAuditLog_inventoryItemId_createdAt_idx" ON "InventoryAuditLog"("inventoryItemId", "createdAt");

-- CreateIndex
CREATE INDEX "FinanceRecord_customerId_type_recordedDate_idx" ON "FinanceRecord"("customerId", "type", "recordedDate");

-- CreateIndex
CREATE INDEX "FinanceRecord_category_idx" ON "FinanceRecord"("category");

-- CreateIndex
CREATE INDEX "FinanceRecord_source_idx" ON "FinanceRecord"("source");

-- CreateIndex
CREATE INDEX "FinanceRecord_fatteningBatchId_recordedDate_idx" ON "FinanceRecord"("fatteningBatchId", "recordedDate");

-- CreateIndex
CREATE INDEX "HealthEvent_customerId_recordedDate_idx" ON "HealthEvent"("customerId", "recordedDate");

-- CreateIndex
CREATE INDEX "HealthEvent_animalId_idx" ON "HealthEvent"("animalId");

-- CreateIndex
CREATE INDEX "HealthEvent_eventType_idx" ON "HealthEvent"("eventType");

-- CreateIndex
CREATE INDEX "VaccineRecord_customerId_scheduledDate_idx" ON "VaccineRecord"("customerId", "scheduledDate");

-- CreateIndex
CREATE INDEX "VaccineRecord_customerId_status_idx" ON "VaccineRecord"("customerId", "status");

-- CreateIndex
CREATE INDEX "VaccineRecord_animalId_idx" ON "VaccineRecord"("animalId");

-- CreateIndex
CREATE INDEX "FarmTreatment_customerId_startDate_idx" ON "FarmTreatment"("customerId", "startDate");

-- CreateIndex
CREATE INDEX "FarmTreatment_customerId_status_idx" ON "FarmTreatment"("customerId", "status");

-- CreateIndex
CREATE INDEX "FarmTreatment_animalId_idx" ON "FarmTreatment"("animalId");

-- CreateIndex
CREATE INDEX "SupportTicket_customerId_status_updatedAt_idx" ON "SupportTicket"("customerId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "SupportTicket_customerId_createdAt_idx" ON "SupportTicket"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportTicket_status_priority_updatedAt_idx" ON "SupportTicket"("status", "priority", "updatedAt");

-- CreateIndex
CREATE INDEX "SupportTicket_assigneeId_status_idx" ON "SupportTicket"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "SupportTicket_requesterUserId_idx" ON "SupportTicket"("requesterUserId");

-- CreateIndex
CREATE INDEX "SupportTicket_slaDueAt_idx" ON "SupportTicket"("slaDueAt");

-- CreateIndex
CREATE INDEX "SupportTicketNote_ticketId_createdAt_idx" ON "SupportTicketNote"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportTicketMessage_ticketId_createdAt_idx" ON "SupportTicketMessage"("ticketId", "createdAt");

-- CreateIndex
CREATE INDEX "SupportTicketAttachment_ticketId_idx" ON "SupportTicketAttachment"("ticketId");

-- CreateIndex
CREATE INDEX "SupportTicketAttachment_messageId_idx" ON "SupportTicketAttachment"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "FeedItem_code_key" ON "FeedItem"("code");

-- CreateIndex
CREATE INDEX "FeedItem_category_isActive_idx" ON "FeedItem"("category", "isActive");

-- CreateIndex
CREATE INDEX "FeedItem_isActive_sortOrder_idx" ON "FeedItem"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "FeedNutrition_feedItemId_key" ON "FeedNutrition"("feedItemId");

-- CreateIndex
CREATE INDEX "FeedInventory_customerId_farmRef_isActive_idx" ON "FeedInventory"("customerId", "farmRef", "isActive");

-- CreateIndex
CREATE INDEX "FeedInventory_feedItemId_idx" ON "FeedInventory"("feedItemId");

-- CreateIndex
CREATE INDEX "FeedInventory_deploymentBranch_idx" ON "FeedInventory"("deploymentBranch");

-- CreateIndex
CREATE UNIQUE INDEX "FeedInventory_customerId_farmRef_displayName_key" ON "FeedInventory"("customerId", "farmRef", "displayName");

-- CreateIndex
CREATE INDEX "FeedPurchase_customerId_farmRef_purchasedAt_idx" ON "FeedPurchase"("customerId", "farmRef", "purchasedAt");

-- CreateIndex
CREATE INDEX "FeedPurchase_feedInventoryId_idx" ON "FeedPurchase"("feedInventoryId");

-- CreateIndex
CREATE INDEX "FeedConsumption_customerId_recordedDate_idx" ON "FeedConsumption"("customerId", "recordedDate");

-- CreateIndex
CREATE INDEX "FeedConsumption_animalId_idx" ON "FeedConsumption"("animalId");

-- CreateIndex
CREATE INDEX "FeedConsumption_feedInventoryId_idx" ON "FeedConsumption"("feedInventoryId");

-- CreateIndex
CREATE INDEX "FeedConsumption_feedItemId_idx" ON "FeedConsumption"("feedItemId");

-- CreateIndex
CREATE UNIQUE INDEX "FeedConsumption_customerId_idempotencyKey_key" ON "FeedConsumption"("customerId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "FeedVendor_verificationStatus_isActive_idx" ON "FeedVendor"("verificationStatus", "isActive");

-- CreateIndex
CREATE INDEX "FeedVendor_districtId_idx" ON "FeedVendor"("districtId");

-- CreateIndex
CREATE INDEX "FeedVendorProduct_vendorId_isActive_idx" ON "FeedVendorProduct"("vendorId", "isActive");

-- CreateIndex
CREATE INDEX "FeedVendorProduct_feedItemId_idx" ON "FeedVendorProduct"("feedItemId");

-- CreateIndex
CREATE INDEX "FeedRecommendationLog_animalId_planDate_idx" ON "FeedRecommendationLog"("animalId", "planDate");

-- CreateIndex
CREATE INDEX "FeedRecommendationLog_customerId_planDate_idx" ON "FeedRecommendationLog"("customerId", "planDate");

-- CreateIndex
CREATE INDEX "LivestockExpense_customerId_recordedDate_idx" ON "LivestockExpense"("customerId", "recordedDate");

-- CreateIndex
CREATE INDEX "LivestockExpense_animalId_idx" ON "LivestockExpense"("animalId");

-- CreateIndex
CREATE INDEX "LivestockExpense_category_idx" ON "LivestockExpense"("category");

-- CreateIndex
CREATE INDEX "FeedAnalyticsCache_expiresAt_idx" ON "FeedAnalyticsCache"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "FeedAnalyticsCache_customerId_farmRef_cacheKey_key" ON "FeedAnalyticsCache"("customerId", "farmRef", "cacheKey");

-- CreateIndex
CREATE INDEX "LivestockAuditLog_customerId_createdAt_idx" ON "LivestockAuditLog"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "LivestockAuditLog_entityType_entityId_idx" ON "LivestockAuditLog"("entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "AiKnowledgeEntry_slug_key" ON "AiKnowledgeEntry"("slug");

-- CreateIndex
CREATE INDEX "AiKnowledgeEntry_contentType_status_idx" ON "AiKnowledgeEntry"("contentType", "status");

-- CreateIndex
CREATE INDEX "AiKnowledgeEntry_status_idx" ON "AiKnowledgeEntry"("status");

-- CreateIndex
CREATE INDEX "AiKnowledgeEntry_sourceId_idx" ON "AiKnowledgeEntry"("sourceId");

-- CreateIndex
CREATE INDEX "AiKnowledgeEntry_importRunId_idx" ON "AiKnowledgeEntry"("importRunId");

-- CreateIndex
CREATE INDEX "AiKnowledgeEntry_clinicalRiskTier_status_idx" ON "AiKnowledgeEntry"("clinicalRiskTier", "status");

-- CreateIndex
CREATE INDEX "AiKnowledgeSourceLicense_licenseType_idx" ON "AiKnowledgeSourceLicense"("licenseType");

-- CreateIndex
CREATE UNIQUE INDEX "AiKnowledgeSource_sourceKey_key" ON "AiKnowledgeSource"("sourceKey");

-- CreateIndex
CREATE INDEX "AiKnowledgeSource_sourceClass_status_idx" ON "AiKnowledgeSource"("sourceClass", "status");

-- CreateIndex
CREATE INDEX "AiKnowledgeSource_status_idx" ON "AiKnowledgeSource"("status");

-- CreateIndex
CREATE INDEX "AiKnowledgeSourceDocument_sourceId_ingestedAt_idx" ON "AiKnowledgeSourceDocument"("sourceId", "ingestedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiKnowledgeSourceDocument_sourceId_checksumSha256_key" ON "AiKnowledgeSourceDocument"("sourceId", "checksumSha256");

-- CreateIndex
CREATE INDEX "AiKnowledgeImportRun_sourceId_startedAt_idx" ON "AiKnowledgeImportRun"("sourceId", "startedAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeImportRun_status_startedAt_idx" ON "AiKnowledgeImportRun"("status", "startedAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeImportRun_pipelineStage_startedAt_idx" ON "AiKnowledgeImportRun"("pipelineStage", "startedAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeImportJob_importRunId_jobStage_idx" ON "AiKnowledgeImportJob"("importRunId", "jobStage");

-- CreateIndex
CREATE INDEX "AiKnowledgeImportJob_status_scheduledAt_idx" ON "AiKnowledgeImportJob"("status", "scheduledAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeValidationItem_importRunId_status_idx" ON "AiKnowledgeValidationItem"("importRunId", "status");

-- CreateIndex
CREATE INDEX "AiKnowledgeValidationItem_importRunId_extractIndex_idx" ON "AiKnowledgeValidationItem"("importRunId", "extractIndex");

-- CreateIndex
CREATE INDEX "AiKnowledgeQuarantineRecord_importRunId_reasonCode_idx" ON "AiKnowledgeQuarantineRecord"("importRunId", "reasonCode");

-- CreateIndex
CREATE INDEX "AiKnowledgeChunk_knowledgeEntryId_stage_idx" ON "AiKnowledgeChunk"("knowledgeEntryId", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "AiKnowledgeChunk_knowledgeEntryId_chunkIndex_stage_key" ON "AiKnowledgeChunk"("knowledgeEntryId", "chunkIndex", "stage");

-- CreateIndex
CREATE INDEX "AiKnowledgeEmbeddingChunk_knowledgeEntryId_active_idx" ON "AiKnowledgeEmbeddingChunk"("knowledgeEntryId", "active");

-- CreateIndex
CREATE INDEX "AiKnowledgeEmbeddingChunk_active_embeddedAt_idx" ON "AiKnowledgeEmbeddingChunk"("active", "embeddedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiKnowledgeEmbeddingChunk_knowledgeEntryId_chunkIndex_entry_key" ON "AiKnowledgeEmbeddingChunk"("knowledgeEntryId", "chunkIndex", "entryVersion");

-- CreateIndex
CREATE INDEX "AiKnowledgeReview_knowledgeEntryId_stage_idx" ON "AiKnowledgeReview"("knowledgeEntryId", "stage");

-- CreateIndex
CREATE INDEX "AiKnowledgeReview_stage_completedAt_idx" ON "AiKnowledgeReview"("stage", "completedAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeApproval_knowledgeEntryId_approvedAt_idx" ON "AiKnowledgeApproval"("knowledgeEntryId", "approvedAt");

-- CreateIndex
CREATE INDEX "AiKnowledgeApproval_approverVetId_idx" ON "AiKnowledgeApproval"("approverVetId");

-- CreateIndex
CREATE UNIQUE INDEX "VkKnowledgeEntity_slug_key" ON "VkKnowledgeEntity"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "VkKnowledgeEntity_currentPublishedVersionId_key" ON "VkKnowledgeEntity"("currentPublishedVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "VkKnowledgeEntity_currentDraftVersionId_key" ON "VkKnowledgeEntity"("currentDraftVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "VkKnowledgeEntity_legacyEntryId_key" ON "VkKnowledgeEntity"("legacyEntryId");

-- CreateIndex
CREATE INDEX "VkKnowledgeEntity_domain_entityType_idx" ON "VkKnowledgeEntity"("domain", "entityType");

-- CreateIndex
CREATE INDEX "VkKnowledgeVersion_entityId_status_idx" ON "VkKnowledgeVersion"("entityId", "status");

-- CreateIndex
CREATE INDEX "VkKnowledgeVersion_status_clinicalRiskTier_idx" ON "VkKnowledgeVersion"("status", "clinicalRiskTier");

-- CreateIndex
CREATE INDEX "VkKnowledgeVersion_publishedAt_idx" ON "VkKnowledgeVersion"("publishedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VkKnowledgeVersion_entityId_versionNumber_key" ON "VkKnowledgeVersion"("entityId", "versionNumber");

-- CreateIndex
CREATE INDEX "VkKnowledgeCitation_versionId_idx" ON "VkKnowledgeCitation"("versionId");

-- CreateIndex
CREATE INDEX "VkKnowledgeCitation_chunkId_idx" ON "VkKnowledgeCitation"("chunkId");

-- CreateIndex
CREATE INDEX "VkKnowledgeCitation_sourceId_idx" ON "VkKnowledgeCitation"("sourceId");

-- CreateIndex
CREATE INDEX "VkKnowledgeChunk_versionId_stage_idx" ON "VkKnowledgeChunk"("versionId", "stage");

-- CreateIndex
CREATE UNIQUE INDEX "VkKnowledgeChunk_versionId_chunkIndex_stage_key" ON "VkKnowledgeChunk"("versionId", "chunkIndex", "stage");

-- CreateIndex
CREATE INDEX "VkKnowledgeEvidence_versionId_assessedAt_idx" ON "VkKnowledgeEvidence"("versionId", "assessedAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeConfidence_versionId_computedAt_idx" ON "VkKnowledgeConfidence"("versionId", "computedAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeReview_versionId_stage_idx" ON "VkKnowledgeReview"("versionId", "stage");

-- CreateIndex
CREATE INDEX "VkKnowledgeReview_stage_completedAt_idx" ON "VkKnowledgeReview"("stage", "completedAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeApproval_versionId_approvedAt_idx" ON "VkKnowledgeApproval"("versionId", "approvedAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeApproval_approverVetId_idx" ON "VkKnowledgeApproval"("approverVetId");

-- CreateIndex
CREATE INDEX "VkKnowledgeAuditEvent_entityId_createdAt_idx" ON "VkKnowledgeAuditEvent"("entityId", "createdAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeAuditEvent_versionId_createdAt_idx" ON "VkKnowledgeAuditEvent"("versionId", "createdAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeAuditEvent_eventType_createdAt_idx" ON "VkKnowledgeAuditEvent"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "VkKnowledgeChangeRequest_versionId_status_idx" ON "VkKnowledgeChangeRequest"("versionId", "status");

-- CreateIndex
CREATE INDEX "VkKnowledgeChangeRequest_requestedById_idx" ON "VkKnowledgeChangeRequest"("requestedById");

-- CreateIndex
CREATE INDEX "VkGovernanceConflict_versionId_status_idx" ON "VkGovernanceConflict"("versionId", "status");

-- CreateIndex
CREATE INDEX "VkGovernanceConflict_conflictType_status_idx" ON "VkGovernanceConflict"("conflictType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "vk_feed_ingredients_ingredientCode_key" ON "vk_feed_ingredients"("ingredientCode");

-- CreateIndex
CREATE UNIQUE INDEX "vk_feed_ingredients_feedItemId_key" ON "vk_feed_ingredients"("feedItemId");

-- CreateIndex
CREATE INDEX "vk_feed_ingredients_bdAvailability_idx" ON "vk_feed_ingredients"("bdAvailability");

-- CreateIndex
CREATE INDEX "vk_feed_ingredients_versionId_idx" ON "vk_feed_ingredients"("versionId");

-- CreateIndex
CREATE INDEX "vk_nutrient_requirements_versionId_idx" ON "vk_nutrient_requirements"("versionId");

-- CreateIndex
CREATE INDEX "vk_nutrient_requirements_species_productionStage_idx" ON "vk_nutrient_requirements"("species", "productionStage");

-- CreateIndex
CREATE UNIQUE INDEX "vk_nutrient_requirements_species_productionStage_breedCateg_key" ON "vk_nutrient_requirements"("species", "productionStage", "breedCategory");

-- CreateIndex
CREATE INDEX "vk_toxic_feed_alerts_substance_idx" ON "vk_toxic_feed_alerts"("substance");

-- CreateIndex
CREATE INDEX "vk_toxic_feed_alerts_versionId_idx" ON "vk_toxic_feed_alerts"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "vk_ration_templates_templateCode_key" ON "vk_ration_templates"("templateCode");

-- CreateIndex
CREATE INDEX "vk_ration_templates_species_productionStage_idx" ON "vk_ration_templates"("species", "productionStage");

-- CreateIndex
CREATE INDEX "vk_ration_templates_versionId_idx" ON "vk_ration_templates"("versionId");

-- CreateIndex
CREATE INDEX "vk_seasonal_feed_calendars_versionId_idx" ON "vk_seasonal_feed_calendars"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "vk_seasonal_feed_calendars_month_regionCode_versionId_key" ON "vk_seasonal_feed_calendars"("month", "regionCode", "versionId");

-- CreateIndex
CREATE INDEX "feed_formulation_requests_customerId_createdAt_idx" ON "feed_formulation_requests"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "feed_formulation_requests_status_idx" ON "feed_formulation_requests"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_feed_advisor_sessions_sessionId_key" ON "ai_feed_advisor_sessions"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_feed_advisor_sessions_formRequestId_key" ON "ai_feed_advisor_sessions"("formRequestId");

-- CreateIndex
CREATE INDEX "ai_feed_advisor_sessions_customerId_createdAt_idx" ON "ai_feed_advisor_sessions"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_feed_advisor_sessions_userId_createdAt_idx" ON "ai_feed_advisor_sessions"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_feed_advisor_sessions_state_idx" ON "ai_feed_advisor_sessions"("state");

-- CreateIndex
CREATE INDEX "vk_feed_knowledge_graph_edges_edgeType_idx" ON "vk_feed_knowledge_graph_edges"("edgeType");

-- CreateIndex
CREATE INDEX "vk_feed_knowledge_graph_edges_fromEntitySlug_idx" ON "vk_feed_knowledge_graph_edges"("fromEntitySlug");

-- CreateIndex
CREATE INDEX "vk_feed_knowledge_graph_edges_toEntitySlug_idx" ON "vk_feed_knowledge_graph_edges"("toEntitySlug");

-- CreateIndex
CREATE UNIQUE INDEX "vk_feed_knowledge_graph_edges_edgeType_fromEntitySlug_toEnt_key" ON "vk_feed_knowledge_graph_edges"("edgeType", "fromEntitySlug", "toEntitySlug");

-- CreateIndex
CREATE UNIQUE INDEX "vet_companies_companyCode_key" ON "vet_companies"("companyCode");

-- CreateIndex
CREATE INDEX "vet_companies_status_idx" ON "vet_companies"("status");

-- CreateIndex
CREATE INDEX "vet_companies_nameEn_idx" ON "vet_companies"("nameEn");

-- CreateIndex
CREATE INDEX "vet_companies_nameBn_idx" ON "vet_companies"("nameBn");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_generics_genericCode_key" ON "medicine_generics"("genericCode");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_generics_knowledgeEntryId_key" ON "medicine_generics"("knowledgeEntryId");

-- CreateIndex
CREATE INDEX "medicine_generics_versionId_idx" ON "medicine_generics"("versionId");

-- CreateIndex
CREATE INDEX "medicine_generics_drugClass_idx" ON "medicine_generics"("drugClass");

-- CreateIndex
CREATE INDEX "medicine_generics_therapeuticCategory_idx" ON "medicine_generics"("therapeuticCategory");

-- CreateIndex
CREATE INDEX "medicine_generics_isActive_idx" ON "medicine_generics"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_brands_brandCode_key" ON "medicine_brands"("brandCode");

-- CreateIndex
CREATE INDEX "medicine_brands_verification_idx" ON "medicine_brands"("verification");

-- CreateIndex
CREATE INDEX "medicine_brands_companyId_idx" ON "medicine_brands"("companyId");

-- CreateIndex
CREATE INDEX "medicine_brands_form_idx" ON "medicine_brands"("form");

-- CreateIndex
CREATE INDEX "medicine_brands_isActive_idx" ON "medicine_brands"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_contracts_contractCode_key" ON "medicine_contracts"("contractCode");

-- CreateIndex
CREATE INDEX "medicine_contracts_contractType_status_idx" ON "medicine_contracts"("contractType", "status");

-- CreateIndex
CREATE INDEX "medicine_contracts_sponsorCompanyId_idx" ON "medicine_contracts"("sponsorCompanyId");

-- CreateIndex
CREATE INDEX "medicine_contracts_effectiveFrom_effectiveUntil_idx" ON "medicine_contracts"("effectiveFrom", "effectiveUntil");

-- CreateIndex
CREATE INDEX "medicine_contracts_organizationId_idx" ON "medicine_contracts"("organizationId");

-- CreateIndex
CREATE INDEX "medicine_contracts_status_idx" ON "medicine_contracts"("status");

-- CreateIndex
CREATE INDEX "medicine_contract_brands_brandId_idx" ON "medicine_contract_brands"("brandId");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_contract_brands_contractId_brandId_key" ON "medicine_contract_brands"("contractId", "brandId");

-- CreateIndex
CREATE INDEX "medicine_contract_audits_contractId_createdAt_idx" ON "medicine_contract_audits"("contractId", "createdAt");

-- CreateIndex
CREATE INDEX "medicine_recommendation_logs_genericId_impressedAt_idx" ON "medicine_recommendation_logs"("genericId", "impressedAt");

-- CreateIndex
CREATE INDEX "medicine_recommendation_logs_customerId_impressedAt_idx" ON "medicine_recommendation_logs"("customerId", "impressedAt");

-- CreateIndex
CREATE INDEX "medicine_recommendation_logs_organizationId_impressedAt_idx" ON "medicine_recommendation_logs"("organizationId", "impressedAt");

-- CreateIndex
CREATE INDEX "medicine_recommendation_logs_sessionId_idx" ON "medicine_recommendation_logs"("sessionId");

-- CreateIndex
CREATE INDEX "vk_medicine_knowledge_graph_edges_edgeType_idx" ON "vk_medicine_knowledge_graph_edges"("edgeType");

-- CreateIndex
CREATE INDEX "vk_medicine_knowledge_graph_edges_fromEntitySlug_idx" ON "vk_medicine_knowledge_graph_edges"("fromEntitySlug");

-- CreateIndex
CREATE INDEX "vk_medicine_knowledge_graph_edges_toEntitySlug_idx" ON "vk_medicine_knowledge_graph_edges"("toEntitySlug");

-- CreateIndex
CREATE UNIQUE INDEX "vk_medicine_knowledge_graph_edges_edgeType_fromEntitySlug_t_key" ON "vk_medicine_knowledge_graph_edges"("edgeType", "fromEntitySlug", "toEntitySlug");

-- CreateIndex
CREATE UNIQUE INDEX "vk_knowledge_links_linkKey_key" ON "vk_knowledge_links"("linkKey");

-- CreateIndex
CREATE INDEX "vk_knowledge_links_edgeType_status_idx" ON "vk_knowledge_links"("edgeType", "status");

-- CreateIndex
CREATE INDEX "vk_knowledge_links_fromRefType_fromRefId_idx" ON "vk_knowledge_links"("fromRefType", "fromRefId");

-- CreateIndex
CREATE INDEX "vk_knowledge_links_toRefType_toRefId_idx" ON "vk_knowledge_links"("toRefType", "toRefId");

-- CreateIndex
CREATE INDEX "vk_knowledge_links_sourceSystem_sourceEdgeId_idx" ON "vk_knowledge_links"("sourceSystem", "sourceEdgeId");

-- CreateIndex
CREATE INDEX "vk_knowledge_links_status_edgeClass_idx" ON "vk_knowledge_links"("status", "edgeClass");

-- CreateIndex
CREATE INDEX "vk_knowledge_links_staging_rebuildBatchId_idx" ON "vk_knowledge_links_staging"("rebuildBatchId");

-- CreateIndex
CREATE UNIQUE INDEX "vk_knowledge_links_staging_rebuildBatchId_linkKey_key" ON "vk_knowledge_links_staging"("rebuildBatchId", "linkKey");

-- CreateIndex
CREATE INDEX "vk_knowledge_link_reviews_linkId_createdAt_idx" ON "vk_knowledge_link_reviews"("linkId", "createdAt");

-- CreateIndex
CREATE INDEX "vk_knowledge_link_approvals_linkId_createdAt_idx" ON "vk_knowledge_link_approvals"("linkId", "createdAt");

-- CreateIndex
CREATE INDEX "vk_knowledge_link_audit_events_linkId_createdAt_idx" ON "vk_knowledge_link_audit_events"("linkId", "createdAt");

-- CreateIndex
CREATE INDEX "vk_knowledge_link_audit_events_eventType_createdAt_idx" ON "vk_knowledge_link_audit_events"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "uvkg_sync_conflicts_status_createdAt_idx" ON "uvkg_sync_conflicts"("status", "createdAt");

-- CreateIndex
CREATE INDEX "uvkg_sync_conflicts_linkKey_idx" ON "uvkg_sync_conflicts"("linkKey");

-- CreateIndex
CREATE UNIQUE INDEX "AiSymptomNode_code_key" ON "AiSymptomNode"("code");

-- CreateIndex
CREATE INDEX "AiSymptomNode_bodySystem_idx" ON "AiSymptomNode"("bodySystem");

-- CreateIndex
CREATE INDEX "AiSymptomCheckSession_userId_createdAt_idx" ON "AiSymptomCheckSession"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiSymptomCheckSession_customerId_idx" ON "AiSymptomCheckSession"("customerId");

-- CreateIndex
CREATE INDEX "SmartRecommendation_customerId_status_dueDate_idx" ON "SmartRecommendation"("customerId", "status", "dueDate");

-- CreateIndex
CREATE INDEX "SmartRecommendation_customerId_farmRef_idx" ON "SmartRecommendation"("customerId", "farmRef");

-- CreateIndex
CREATE INDEX "DewormingRecord_animalId_idx" ON "DewormingRecord"("animalId");

-- CreateIndex
CREATE INDEX "DewormingRecord_customerId_nextDueDate_idx" ON "DewormingRecord"("customerId", "nextDueDate");

-- CreateIndex
CREATE INDEX "FarmRiskSnapshot_customerId_farmRef_computedAt_idx" ON "FarmRiskSnapshot"("customerId", "farmRef", "computedAt");

-- CreateIndex
CREATE INDEX "RegionalOutbreakSignal_effectiveDate_idx" ON "RegionalOutbreakSignal"("effectiveDate");

-- CreateIndex
CREATE INDEX "RegionalOutbreakSignal_diseaseSlug_idx" ON "RegionalOutbreakSignal"("diseaseSlug");

-- CreateIndex
CREATE UNIQUE INDEX "di_disease_registry_code_key" ON "di_disease_registry"("code");

-- CreateIndex
CREATE UNIQUE INDEX "di_disease_registry_slug_key" ON "di_disease_registry"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "di_disease_registry_vkEntityId_key" ON "di_disease_registry"("vkEntityId");

-- CreateIndex
CREATE INDEX "di_disease_registry_status_category_idx" ON "di_disease_registry"("status", "category");

-- CreateIndex
CREATE INDEX "di_disease_aliases_alias_idx" ON "di_disease_aliases"("alias");

-- CreateIndex
CREATE INDEX "di_disease_aliases_registryId_idx" ON "di_disease_aliases"("registryId");

-- CreateIndex
CREATE UNIQUE INDEX "di_disease_species_matrix_registryId_species_key" ON "di_disease_species_matrix"("registryId", "species");

-- CreateIndex
CREATE INDEX "di_disease_version_pointer_registryId_effectiveFrom_idx" ON "di_disease_version_pointer"("registryId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "di_graph_nodes_legacySymptomNodeId_key" ON "di_graph_nodes"("legacySymptomNodeId");

-- CreateIndex
CREATE INDEX "di_graph_nodes_nodeKind_idx" ON "di_graph_nodes"("nodeKind");

-- CreateIndex
CREATE UNIQUE INDEX "di_graph_nodes_nodeKind_refId_key" ON "di_graph_nodes"("nodeKind", "refId");

-- CreateIndex
CREATE INDEX "di_graph_edges_edgeType_status_idx" ON "di_graph_edges"("edgeType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "di_graph_edges_fromNodeId_toNodeId_edgeType_key" ON "di_graph_edges"("fromNodeId", "toNodeId", "edgeType");

-- CreateIndex
CREATE UNIQUE INDEX "di_symptom_taxonomy_code_key" ON "di_symptom_taxonomy"("code");

-- CreateIndex
CREATE UNIQUE INDEX "di_symptom_taxonomy_legacyNodeId_key" ON "di_symptom_taxonomy"("legacyNodeId");

-- CreateIndex
CREATE INDEX "di_symptom_taxonomy_bodySystem_idx" ON "di_symptom_taxonomy"("bodySystem");

-- CreateIndex
CREATE INDEX "di_symptom_colloquial_phrase_idx" ON "di_symptom_colloquial"("phrase");

-- CreateIndex
CREATE INDEX "di_differential_runs_caseId_createdAt_idx" ON "di_differential_runs"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "di_differential_candidates_runId_rank_idx" ON "di_differential_candidates"("runId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "di_species_profiles_species_key" ON "di_species_profiles"("species");

-- CreateIndex
CREATE INDEX "di_prevalence_table_registryId_species_idx" ON "di_prevalence_table"("registryId", "species");

-- CreateIndex
CREATE UNIQUE INDEX "di_outbreak_signals_legacyRegionalId_key" ON "di_outbreak_signals"("legacyRegionalId");

-- CreateIndex
CREATE INDEX "di_outbreak_signals_effectiveDate_idx" ON "di_outbreak_signals"("effectiveDate");

-- CreateIndex
CREATE INDEX "di_outbreak_signals_diseaseSlug_idx" ON "di_outbreak_signals"("diseaseSlug");

-- CreateIndex
CREATE INDEX "di_outbreak_signals_registryId_idx" ON "di_outbreak_signals"("registryId");

-- CreateIndex
CREATE UNIQUE INDEX "di_outbreak_aggregates_diseaseSlug_divisionId_districtId_ag_key" ON "di_outbreak_aggregates"("diseaseSlug", "divisionId", "districtId", "aggregateDate");

-- CreateIndex
CREATE INDEX "di_outbreak_subscriptions_userId_active_idx" ON "di_outbreak_subscriptions"("userId", "active");

-- CreateIndex
CREATE INDEX "di_outbreak_alert_logs_subscriptionId_deliveredAt_idx" ON "di_outbreak_alert_logs"("subscriptionId", "deliveredAt");

-- CreateIndex
CREATE UNIQUE INDEX "di_safety_policies_version_key" ON "di_safety_policies"("version");

-- CreateIndex
CREATE INDEX "di_safety_evaluation_logs_caseId_createdAt_idx" ON "di_safety_evaluation_logs"("caseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "di_case_sessions_legacyMemoryKey_key" ON "di_case_sessions"("legacyMemoryKey");

-- CreateIndex
CREATE INDEX "di_case_sessions_userId_createdAt_idx" ON "di_case_sessions"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "di_case_sessions_customerId_idx" ON "di_case_sessions"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "di_case_turns_caseId_turnIndex_key" ON "di_case_turns"("caseId", "turnIndex");

-- CreateIndex
CREATE INDEX "di_case_escalations_caseId_idx" ON "di_case_escalations"("caseId");

-- CreateIndex
CREATE INDEX "di_analytics_events_eventType_createdAt_idx" ON "di_analytics_events"("eventType", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "di_analytics_daily_metricDate_dimensionKey_key" ON "di_analytics_daily"("metricDate", "dimensionKey");

-- CreateIndex
CREATE INDEX "di_corpus_gap_tickets_status_createdAt_idx" ON "di_corpus_gap_tickets"("status", "createdAt");

-- CreateIndex
CREATE INDEX "di_vet_case_reviews_vetId_status_idx" ON "di_vet_case_reviews"("vetId", "status");

-- CreateIndex
CREATE INDEX "di_vet_gap_tickets_status_idx" ON "di_vet_gap_tickets"("status");

-- CreateIndex
CREATE INDEX "AiUsageRecord_createdAt_feature_idx" ON "AiUsageRecord"("createdAt", "feature");

-- CreateIndex
CREATE INDEX "AiUsageRecord_createdAt_provider_success_idx" ON "AiUsageRecord"("createdAt", "provider", "success");

-- CreateIndex
CREATE INDEX "AiUsageRecord_userId_idx" ON "AiUsageRecord"("userId");

-- CreateIndex
CREATE INDEX "AiUsageRecord_userId_createdAt_idx" ON "AiUsageRecord"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageRecord_customerId_createdAt_idx" ON "AiUsageRecord"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageRecord_doctorId_createdAt_idx" ON "AiUsageRecord"("doctorId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageRecord_organizationId_createdAt_idx" ON "AiUsageRecord"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageDailyRollup_bucketDate_idx" ON "AiUsageDailyRollup"("bucketDate");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsageDailyRollup_bucketDate_feature_provider_model_key" ON "AiUsageDailyRollup"("bucketDate", "feature", "provider", "model");

-- CreateIndex
CREATE INDEX "AiUsageUserDailyRollup_userId_bucketDate_idx" ON "AiUsageUserDailyRollup"("userId", "bucketDate");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsageUserDailyRollup_bucketDate_userId_feature_provider_m_key" ON "AiUsageUserDailyRollup"("bucketDate", "userId", "feature", "provider", "model");

-- CreateIndex
CREATE INDEX "AiUsageCustomerDailyRollup_customerId_bucketDate_idx" ON "AiUsageCustomerDailyRollup"("customerId", "bucketDate");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsageCustomerDailyRollup_bucketDate_customerId_feature_pr_key" ON "AiUsageCustomerDailyRollup"("bucketDate", "customerId", "feature", "provider", "model");

-- CreateIndex
CREATE INDEX "AiUsageMonthlyRollup_bucketMonth_dimensionType_idx" ON "AiUsageMonthlyRollup"("bucketMonth", "dimensionType");

-- CreateIndex
CREATE INDEX "AiUsageMonthlyRollup_dimensionType_dimensionId_bucketMonth_idx" ON "AiUsageMonthlyRollup"("dimensionType", "dimensionId", "bucketMonth");

-- CreateIndex
CREATE UNIQUE INDEX "AiUsageMonthlyRollup_bucketMonth_dimensionType_dimensionId__key" ON "AiUsageMonthlyRollup"("bucketMonth", "dimensionType", "dimensionId", "provider", "model");

-- CreateIndex
CREATE INDEX "AiProviderHealthSnapshot_provider_probedAt_idx" ON "AiProviderHealthSnapshot"("provider", "probedAt");

-- CreateIndex
CREATE INDEX "AiUsageAlert_alertType_createdAt_idx" ON "AiUsageAlert"("alertType", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsageAlert_acknowledged_createdAt_idx" ON "AiUsageAlert"("acknowledged", "createdAt");

-- CreateIndex
CREATE INDEX "admin_analytics_scopes_userId_enabled_idx" ON "admin_analytics_scopes"("userId", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "admin_analytics_scopes_userId_scopeLevel_organizationId_bra_key" ON "admin_analytics_scopes"("userId", "scopeLevel", "organizationId", "branchId");

-- CreateIndex
CREATE INDEX "ai_analytics_reconciliation_runs_runType_bucketKey_idx" ON "ai_analytics_reconciliation_runs"("runType", "bucketKey");

-- CreateIndex
CREATE INDEX "ai_analytics_reconciliation_runs_status_startedAt_idx" ON "ai_analytics_reconciliation_runs"("status", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiPromptTemplate_key_key" ON "AiPromptTemplate"("key");

-- CreateIndex
CREATE INDEX "AiPromptTemplate_status_idx" ON "AiPromptTemplate"("status");

-- CreateIndex
CREATE INDEX "AiSmartAlert_customerId_status_idx" ON "AiSmartAlert"("customerId", "status");

-- CreateIndex
CREATE INDEX "AiSmartAlert_scheduledAt_idx" ON "AiSmartAlert"("scheduledAt");

-- CreateIndex
CREATE INDEX "AiFollowUpSuggestion_userId_dismissed_idx" ON "AiFollowUpSuggestion"("userId", "dismissed");

-- CreateIndex
CREATE INDEX "AiFollowUpSuggestion_customerId_idx" ON "AiFollowUpSuggestion"("customerId");

-- CreateIndex
CREATE INDEX "ai_providers_scopeKey_providerKey_idx" ON "ai_providers"("scopeKey", "providerKey");

-- CreateIndex
CREATE INDEX "ai_providers_tenantId_branchId_idx" ON "ai_providers"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "ai_providers_enabled_deletedAt_idx" ON "ai_providers"("enabled", "deletedAt");

-- CreateIndex
CREATE INDEX "ai_providers_deletedAt_idx" ON "ai_providers"("deletedAt");

-- CreateIndex
CREATE INDEX "ai_models_providerId_enabled_idx" ON "ai_models"("providerId", "enabled");

-- CreateIndex
CREATE INDEX "ai_models_modelFamily_enabled_idx" ON "ai_models"("modelFamily", "enabled");

-- CreateIndex
CREATE INDEX "ai_models_source_modelCategory_idx" ON "ai_models"("source", "modelCategory");

-- CreateIndex
CREATE INDEX "ai_models_extensionId_idx" ON "ai_models"("extensionId");

-- CreateIndex
CREATE INDEX "ai_models_deletedAt_idx" ON "ai_models"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_models_scopeKey_providerId_modelKey_key" ON "ai_models"("scopeKey", "providerId", "modelKey");

-- CreateIndex
CREATE INDEX "ai_model_rate_history_modelId_rateVersion_idx" ON "ai_model_rate_history"("modelId", "rateVersion");

-- CreateIndex
CREATE INDEX "ai_model_rate_history_modelId_effectiveFrom_idx" ON "ai_model_rate_history"("modelId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "ai_api_keys_providerId_status_idx" ON "ai_api_keys"("providerId", "status");

-- CreateIndex
CREATE INDEX "ai_api_keys_scopeKey_providerId_idx" ON "ai_api_keys"("scopeKey", "providerId");

-- CreateIndex
CREATE INDEX "ai_api_keys_providerId_scopeKey_isPrimary_idx" ON "ai_api_keys"("providerId", "scopeKey", "isPrimary");

-- CreateIndex
CREATE INDEX "ai_api_keys_deletedAt_idx" ON "ai_api_keys"("deletedAt");

-- CreateIndex
CREATE INDEX "ai_routes_scopeKey_routeKey_idx" ON "ai_routes"("scopeKey", "routeKey");

-- CreateIndex
CREATE INDEX "ai_routes_taskType_enabled_priority_idx" ON "ai_routes"("taskType", "enabled", "priority");

-- CreateIndex
CREATE INDEX "ai_routes_tenantId_branchId_idx" ON "ai_routes"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "ai_routes_deletedAt_idx" ON "ai_routes"("deletedAt");

-- CreateIndex
CREATE INDEX "ai_prompts_scopeKey_promptKey_status_idx" ON "ai_prompts"("scopeKey", "promptKey", "status");

-- CreateIndex
CREATE INDEX "ai_prompts_taskType_status_idx" ON "ai_prompts"("taskType", "status");

-- CreateIndex
CREATE INDEX "ai_prompts_deletedAt_idx" ON "ai_prompts"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_prompts_scopeKey_promptKey_version_key" ON "ai_prompts"("scopeKey", "promptKey", "version");

-- CreateIndex
CREATE INDEX "ai_usage_logs_createdAt_taskType_idx" ON "ai_usage_logs"("createdAt", "taskType");

-- CreateIndex
CREATE INDEX "ai_usage_logs_tenantId_branchId_createdAt_idx" ON "ai_usage_logs"("tenantId", "branchId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_logs_organizationId_createdAt_idx" ON "ai_usage_logs"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_logs_userId_createdAt_idx" ON "ai_usage_logs"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_logs_providerId_createdAt_idx" ON "ai_usage_logs"("providerId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_logs_routeId_createdAt_idx" ON "ai_usage_logs"("routeId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_usage_logs_sessionId_createdAt_idx" ON "ai_usage_logs"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_failover_rules_routeId_enabled_priority_idx" ON "ai_failover_rules"("routeId", "enabled", "priority");

-- CreateIndex
CREATE INDEX "ai_failover_rules_scopeKey_enabled_idx" ON "ai_failover_rules"("scopeKey", "enabled");

-- CreateIndex
CREATE INDEX "ai_failover_rules_deletedAt_idx" ON "ai_failover_rules"("deletedAt");

-- CreateIndex
CREATE INDEX "ai_settings_scopeKey_settingsKey_idx" ON "ai_settings"("scopeKey", "settingsKey");

-- CreateIndex
CREATE INDEX "ai_settings_tenantId_branchId_idx" ON "ai_settings"("tenantId", "branchId");

-- CreateIndex
CREATE INDEX "ai_settings_category_idx" ON "ai_settings"("category");

-- CreateIndex
CREATE INDEX "ai_settings_deletedAt_idx" ON "ai_settings"("deletedAt");

-- CreateIndex
CREATE INDEX "ai_api_key_audit_logs_apiKeyId_createdAt_idx" ON "ai_api_key_audit_logs"("apiKeyId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_api_key_audit_logs_providerKey_createdAt_idx" ON "ai_api_key_audit_logs"("providerKey", "createdAt");

-- CreateIndex
CREATE INDEX "ai_api_key_audit_logs_action_createdAt_idx" ON "ai_api_key_audit_logs"("action", "createdAt");

-- CreateIndex
CREATE INDEX "ai_marketplace_extensions_scopeKey_status_enabled_idx" ON "ai_marketplace_extensions"("scopeKey", "status", "enabled");

-- CreateIndex
CREATE INDEX "ai_marketplace_extensions_adapterType_idx" ON "ai_marketplace_extensions"("adapterType");

-- CreateIndex
CREATE INDEX "ai_marketplace_extensions_providerKey_idx" ON "ai_marketplace_extensions"("providerKey");

-- CreateIndex
CREATE INDEX "ai_marketplace_extensions_deletedAt_idx" ON "ai_marketplace_extensions"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ai_marketplace_extensions_scopeKey_extensionKey_version_key" ON "ai_marketplace_extensions"("scopeKey", "extensionKey", "version");

-- CreateIndex
CREATE INDEX "ProviderPresence_kind_isOnline_lastSeenAt_idx" ON "ProviderPresence"("kind", "isOnline", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderPresence_kind_providerId_key" ON "ProviderPresence"("kind", "providerId");

-- CreateIndex
CREATE INDEX "PartnerScheduleSlot_userId_weekday_idx" ON "PartnerScheduleSlot"("userId", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "HealthWorkerProfile_userId_key" ON "HealthWorkerProfile"("userId");

-- CreateIndex
CREATE INDEX "HealthWorkerProfile_providerStatus_idx" ON "HealthWorkerProfile"("providerStatus");

-- CreateIndex
CREATE INDEX "HealthWorkerProfileArea_areaId_idx" ON "HealthWorkerProfileArea"("areaId");

-- CreateIndex
CREATE UNIQUE INDEX "HealthWorkerProfileArea_healthWorkerId_areaId_key" ON "HealthWorkerProfileArea"("healthWorkerId", "areaId");

-- CreateIndex
CREATE INDEX "Farm_customerId_active_idx" ON "Farm"("customerId", "active");

-- CreateIndex
CREATE INDEX "Farm_unionId_idx" ON "Farm"("unionId");

-- CreateIndex
CREATE INDEX "Farm_siteId_idx" ON "Farm"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "FarmSite_customerId_key" ON "FarmSite"("customerId");

-- CreateIndex
CREATE INDEX "FarmShed_farmId_isActive_idx" ON "FarmShed"("farmId", "isActive");

-- CreateIndex
CREATE INDEX "FarmMember_customerId_status_idx" ON "FarmMember"("customerId", "status");

-- CreateIndex
CREATE INDEX "FarmMember_phone_idx" ON "FarmMember"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "FarmMember_farmId_phone_key" ON "FarmMember"("farmId", "phone");

-- CreateIndex
CREATE INDEX "FarmTask_farmId_status_dueOn_idx" ON "FarmTask"("farmId", "status", "dueOn");

-- CreateIndex
CREATE INDEX "FarmTask_assignedToMemberId_status_idx" ON "FarmTask"("assignedToMemberId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FarmTypeConfig_code_key" ON "FarmTypeConfig"("code");

-- CreateIndex
CREATE INDEX "FarmTypeConfig_parentCode_sortOrder_idx" ON "FarmTypeConfig"("parentCode", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "VaccinationGroup_code_key" ON "VaccinationGroup"("code");

-- CreateIndex
CREATE INDEX "VaccinationGroup_speciesCode_status_idx" ON "VaccinationGroup"("speciesCode", "status");

-- CreateIndex
CREATE INDEX "VaccinationGroup_status_sortOrder_idx" ON "VaccinationGroup"("status", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "VaccineDisease_code_key" ON "VaccineDisease"("code");

-- CreateIndex
CREATE INDEX "VaccineDisease_status_sortOrder_idx" ON "VaccineDisease"("status", "sortOrder");

-- CreateIndex
CREATE INDEX "VaccinationGroupDisease_diseaseId_idx" ON "VaccinationGroupDisease"("diseaseId");

-- CreateIndex
CREATE INDEX "VaccinationGroupDisease_groupId_status_idx" ON "VaccinationGroupDisease"("groupId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VaccinationGroupDisease_groupId_diseaseId_key" ON "VaccinationGroupDisease"("groupId", "diseaseId");

-- CreateIndex
CREATE INDEX "Flock_customerId_status_idx" ON "Flock"("customerId", "status");

-- CreateIndex
CREATE INDEX "Flock_farmId_idx" ON "Flock"("farmId");

-- CreateIndex
CREATE INDEX "Flock_groupId_idx" ON "Flock"("groupId");

-- CreateIndex
CREATE INDEX "Flock_deletedAt_idx" ON "Flock"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "VaccineRule_code_key" ON "VaccineRule"("code");

-- CreateIndex
CREATE INDEX "VaccineRule_diseaseId_idx" ON "VaccineRule"("diseaseId");

-- CreateIndex
CREATE INDEX "VaccineRuleVersion_status_idx" ON "VaccineRuleVersion"("status");

-- CreateIndex
CREATE UNIQUE INDEX "VaccineRuleVersion_ruleId_versionNo_key" ON "VaccineRuleVersion"("ruleId", "versionNo");

-- CreateIndex
CREATE INDEX "VaccineRuleCatchUp_versionId_idx" ON "VaccineRuleCatchUp"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "VaccineProduct_code_key" ON "VaccineProduct"("code");

-- CreateIndex
CREATE INDEX "VaccineProduct_verification_isActive_idx" ON "VaccineProduct"("verification", "isActive");

-- CreateIndex
CREATE INDEX "VaccineSponsorship_productId_isActive_idx" ON "VaccineSponsorship"("productId", "isActive");

-- CreateIndex
CREATE INDEX "VaccineSponsorship_sponsorCompanyId_idx" ON "VaccineSponsorship"("sponsorCompanyId");

-- CreateIndex
CREATE INDEX "VaccineProductSuggestionLog_planItemId_idx" ON "VaccineProductSuggestionLog"("planItemId");

-- CreateIndex
CREATE INDEX "VaccineProductSuggestionLog_createdAt_idx" ON "VaccineProductSuggestionLog"("createdAt");

-- CreateIndex
CREATE INDEX "VaccinationSubjectSetup_customerId_idx" ON "VaccinationSubjectSetup"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "VaccinationSubjectSetup_subjectKind_subjectId_key" ON "VaccinationSubjectSetup"("subjectKind", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "VaccinationEvent_dedupeKey_key" ON "VaccinationEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "VaccinationEvent_subjectKind_subjectId_administeredOn_idx" ON "VaccinationEvent"("subjectKind", "subjectId", "administeredOn");

-- CreateIndex
CREATE INDEX "VaccinationEvent_customerId_idx" ON "VaccinationEvent"("customerId");

-- CreateIndex
CREATE INDEX "VaccinationEvent_diseaseId_idx" ON "VaccinationEvent"("diseaseId");

-- CreateIndex
CREATE INDEX "VaccinationPlan_customerId_status_idx" ON "VaccinationPlan"("customerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "VaccinationPlan_subjectKind_subjectId_versionNo_key" ON "VaccinationPlan"("subjectKind", "subjectId", "versionNo");

-- CreateIndex
CREATE INDEX "VaccinationPlanItem_planId_idx" ON "VaccinationPlanItem"("planId");

-- CreateIndex
CREATE INDEX "VaccinationPlanItem_diseaseId_idx" ON "VaccinationPlanItem"("diseaseId");

-- CreateIndex
CREATE UNIQUE INDEX "VaccineReminder_dedupeKey_key" ON "VaccineReminder"("dedupeKey");

-- CreateIndex
CREATE INDEX "VaccineReminder_status_scheduledFor_idx" ON "VaccineReminder"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "VaccineReminder_planItemId_idx" ON "VaccineReminder"("planItemId");

-- CreateIndex
CREATE INDEX "VaccineCoAdminRule_status_idx" ON "VaccineCoAdminRule"("status");

-- CreateIndex
CREATE UNIQUE INDEX "VaccineCoAdminRule_diseaseAId_diseaseBId_groupCode_key" ON "VaccineCoAdminRule"("diseaseAId", "diseaseBId", "groupCode");

-- CreateIndex
CREATE INDEX "ProviderServiceOffering_kind_providerId_isActive_sortOrder_idx" ON "ProviderServiceOffering"("kind", "providerId", "isActive", "sortOrder");

-- CreateIndex
CREATE INDEX "ProviderServiceOffering_approval_idx" ON "ProviderServiceOffering"("approval");

-- CreateIndex
CREATE INDEX "ProviderServiceOffering_pendingEditAt_idx" ON "ProviderServiceOffering"("pendingEditAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderServiceImage_uploadedFileId_key" ON "ProviderServiceImage"("uploadedFileId");

-- CreateIndex
CREATE INDEX "ProviderServiceImage_offeringId_approval_sortOrder_idx" ON "ProviderServiceImage"("offeringId", "approval", "sortOrder");

-- CreateIndex
CREATE INDEX "ProviderServiceImage_approval_idx" ON "ProviderServiceImage"("approval");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderServiceReview_serviceRequestId_key" ON "ProviderServiceReview"("serviceRequestId");

-- CreateIndex
CREATE INDEX "ProviderServiceReview_offeringId_status_createdAt_idx" ON "ProviderServiceReview"("offeringId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ProviderServiceReview_customerId_idx" ON "ProviderServiceReview"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerDocument_uploadedFileId_key" ON "PartnerDocument"("uploadedFileId");

-- CreateIndex
CREATE INDEX "PartnerDocument_userId_role_idx" ON "PartnerDocument"("userId", "role");

-- CreateIndex
CREATE INDEX "PartnerDocument_reviewStatus_idx" ON "PartnerDocument"("reviewStatus");

-- CreateIndex
CREATE INDEX "DoctorTrack_kind_status_idx" ON "DoctorTrack"("kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DoctorTrack_doctorProfileId_kind_key" ON "DoctorTrack"("doctorProfileId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCatalogItem_key_key" ON "ServiceCatalogItem"("key");

-- CreateIndex
CREATE INDEX "ServiceCatalogItem_isActive_sortOrder_idx" ON "ServiceCatalogItem"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogCategory_key_key" ON "CatalogCategory"("key");

-- CreateIndex
CREATE INDEX "CatalogCategory_parentId_sortOrder_idx" ON "CatalogCategory"("parentId", "sortOrder");

-- CreateIndex
CREATE INDEX "ServiceCatalogCategory_categoryId_idx" ON "ServiceCatalogCategory"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCatalogMedia_uploadedFileId_key" ON "ServiceCatalogMedia"("uploadedFileId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceCatalogMedia_mediaAssetId_key" ON "ServiceCatalogMedia"("mediaAssetId");

-- CreateIndex
CREATE INDEX "ServiceCatalogMedia_catalogId_kind_sortOrder_idx" ON "ServiceCatalogMedia"("catalogId", "kind", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderServiceVideo_offeringId_key" ON "ProviderServiceVideo"("offeringId");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderServiceVideo_mediaAssetId_key" ON "ProviderServiceVideo"("mediaAssetId");

-- CreateIndex
CREATE INDEX "ProviderServiceVideo_approval_idx" ON "ProviderServiceVideo"("approval");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_uploadedFileId_key" ON "MediaAsset"("uploadedFileId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_originalKey_key" ON "MediaAsset"("originalKey");

-- CreateIndex
CREATE INDEX "MediaAsset_ownerUserId_createdAt_idx" ON "MediaAsset"("ownerUserId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAsset_status_idx" ON "MediaAsset"("status");

-- CreateIndex
CREATE INDEX "MediaAsset_kind_status_idx" ON "MediaAsset"("kind", "status");

-- CreateIndex
CREATE INDEX "MediaAsset_purpose_idx" ON "MediaAsset"("purpose");

-- CreateIndex
CREATE INDEX "MediaAsset_relatedType_relatedId_idx" ON "MediaAsset"("relatedType", "relatedId");

-- CreateIndex
CREATE INDEX "MediaAsset_createdAt_idx" ON "MediaAsset"("createdAt");

-- CreateIndex
CREATE INDEX "MediaVariant_assetId_idx" ON "MediaVariant"("assetId");

-- CreateIndex
CREATE UNIQUE INDEX "MediaVariant_assetId_kind_label_key" ON "MediaVariant"("assetId", "kind", "label");

-- CreateIndex
CREATE INDEX "MediaUpload_assetId_idx" ON "MediaUpload"("assetId");

-- CreateIndex
CREATE INDEX "MediaUpload_status_expiresAt_idx" ON "MediaUpload"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "MediaUpload_ownerUserId_idempotencyKey_key" ON "MediaUpload"("ownerUserId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "MediaProcessingJob_idempotencyKey_key" ON "MediaProcessingJob"("idempotencyKey");

-- CreateIndex
CREATE INDEX "MediaProcessingJob_assetId_idx" ON "MediaProcessingJob"("assetId");

-- CreateIndex
CREATE INDEX "MediaProcessingJob_status_createdAt_idx" ON "MediaProcessingJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAccessPermission_assetId_idx" ON "MediaAccessPermission"("assetId");

-- CreateIndex
CREATE INDEX "MediaAccessPermission_granteeUserId_idx" ON "MediaAccessPermission"("granteeUserId");

-- CreateIndex
CREATE INDEX "MediaAuditLog_assetId_createdAt_idx" ON "MediaAuditLog"("assetId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAuditLog_actorUserId_createdAt_idx" ON "MediaAuditLog"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "MediaAuditLog_action_createdAt_idx" ON "MediaAuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "ContactViolation_userId_status_idx" ON "ContactViolation"("userId", "status");

-- CreateIndex
CREATE INDEX "ContactViolation_status_createdAt_idx" ON "ContactViolation"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ContactViolation_source_idx" ON "ContactViolation"("source");

-- CreateIndex
CREATE UNIQUE INDEX "PartnerPublicProfile_userId_key" ON "PartnerPublicProfile"("userId");

-- CreateIndex
CREATE INDEX "PartnerPublicProfile_pendingPhotoFileId_idx" ON "PartnerPublicProfile"("pendingPhotoFileId");

-- CreateIndex
CREATE INDEX "PartnerPublicProfile_pendingCoverFileId_idx" ON "PartnerPublicProfile"("pendingCoverFileId");

-- CreateIndex
CREATE UNIQUE INDEX "WalletAccount_userId_key" ON "WalletAccount"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "WalletTransaction_idempotencyKey_key" ON "WalletTransaction"("idempotencyKey");

-- CreateIndex
CREATE INDEX "WalletTransaction_accountId_createdAt_idx" ON "WalletTransaction"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "WalletTransaction_serviceRequestId_idx" ON "WalletTransaction"("serviceRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "ServicePayment_idempotencyKey_key" ON "ServicePayment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ServicePayment_serviceRequestId_idx" ON "ServicePayment"("serviceRequestId");

-- CreateIndex
CREATE INDEX "ServicePayment_customerUserId_idx" ON "ServicePayment"("customerUserId");

-- CreateIndex
CREATE INDEX "ServicePayment_status_idx" ON "ServicePayment"("status");

-- CreateIndex
CREATE INDEX "ServicePayment_externalId_idx" ON "ServicePayment"("externalId");

-- CreateIndex
CREATE INDEX "ServiceVisitProof_serviceRequestId_idx" ON "ServiceVisitProof"("serviceRequestId");

-- CreateIndex
CREATE INDEX "ServiceDispute_status_createdAt_idx" ON "ServiceDispute"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ServiceDispute_serviceRequestId_idx" ON "ServiceDispute"("serviceRequestId");

-- CreateIndex
CREATE INDEX "ProviderLocationPoint_serviceRequestId_recordedAt_idx" ON "ProviderLocationPoint"("serviceRequestId", "recordedAt");

-- CreateIndex
CREATE INDEX "ProviderLocationPoint_recordedAt_idx" ON "ProviderLocationPoint"("recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FeedRequirementSet_versionNo_key" ON "FeedRequirementSet"("versionNo");

-- CreateIndex
CREATE INDEX "FeedRequirementSet_status_idx" ON "FeedRequirementSet"("status");

-- CreateIndex
CREATE INDEX "FeedPriceMain_ingredientCode_idx" ON "FeedPriceMain"("ingredientCode");

-- CreateIndex
CREATE UNIQUE INDEX "FeedPriceMain_ingredientCode_regionKey_key" ON "FeedPriceMain"("ingredientCode", "regionKey");

-- CreateIndex
CREATE INDEX "FeedPriceChangeRequest_status_createdAt_idx" ON "FeedPriceChangeRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "FeedPriceChangeRequest_ingredientCode_regionKey_idx" ON "FeedPriceChangeRequest"("ingredientCode", "regionKey");

-- CreateIndex
CREATE INDEX "FeedPriceAudit_ingredientCode_createdAt_idx" ON "FeedPriceAudit"("ingredientCode", "createdAt");

-- CreateIndex
CREATE INDEX "FeedRationPlan_customerId_status_idx" ON "FeedRationPlan"("customerId", "status");

-- CreateIndex
CREATE INDEX "FeedRationPlan_animalId_status_idx" ON "FeedRationPlan"("animalId", "status");

-- CreateIndex
CREATE INDEX "FeedRationPlan_animalId_kind_status_idx" ON "FeedRationPlan"("animalId", "kind", "status");

-- CreateIndex
CREATE INDEX "FeedOversightEvent_animalId_createdAt_idx" ON "FeedOversightEvent"("animalId", "createdAt");

-- CreateIndex
CREATE INDEX "FeedOversightEvent_customerId_createdAt_idx" ON "FeedOversightEvent"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "FeedOversightEvent_action_createdAt_idx" ON "FeedOversightEvent"("action", "createdAt");

-- CreateIndex
CREATE INDEX "FeedOversightEvent_createdAt_idx" ON "FeedOversightEvent"("createdAt");

-- CreateIndex
CREATE INDEX "PartnerFreeSlot_userId_startsAt_idx" ON "PartnerFreeSlot"("userId", "startsAt");

-- CreateIndex
CREATE INDEX "PartnerFreeSlot_startsAt_idx" ON "PartnerFreeSlot"("startsAt");

-- CreateIndex
CREATE INDEX "FreeSlotBooking_customerId_status_idx" ON "FreeSlotBooking"("customerId", "status");

-- CreateIndex
CREATE INDEX "FreeSlotBooking_slotId_status_idx" ON "FreeSlotBooking"("slotId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FreeSlotBooking_slotId_customerId_key" ON "FreeSlotBooking"("slotId", "customerId");

-- CreateIndex
CREATE INDEX "PointLedger_userId_createdAt_idx" ON "PointLedger"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PointLedger_createdAt_idx" ON "PointLedger"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PointLedger_userId_eventType_refId_key" ON "PointLedger"("userId", "eventType", "refId");

-- CreateIndex
CREATE INDEX "FreeQuestionComment_requestId_createdAt_idx" ON "FreeQuestionComment"("requestId", "createdAt");

-- CreateIndex
CREATE INDEX "FreeQuestionComment_status_idx" ON "FreeQuestionComment"("status");

-- CreateIndex
CREATE INDEX "FreeQuestionCommentReport_status_createdAt_idx" ON "FreeQuestionCommentReport"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FreeQuestionCommentReport_commentId_reporterUserId_key" ON "FreeQuestionCommentReport"("commentId", "reporterUserId");

-- CreateIndex
CREATE INDEX "FreeZoneRewardPeriod_status_endsAt_idx" ON "FreeZoneRewardPeriod"("status", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "FreeZoneRewardPrize_periodId_rank_key" ON "FreeZoneRewardPrize"("periodId", "rank");

-- CreateIndex
CREATE INDEX "FreeZoneRewardWinner_userId_idx" ON "FreeZoneRewardWinner"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeZoneRewardWinner_periodId_userId_key" ON "FreeZoneRewardWinner"("periodId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeZoneRewardAppeal_periodId_userId_key" ON "FreeZoneRewardAppeal"("periodId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeZoneReview_requestId_key" ON "FreeZoneReview"("requestId");

-- CreateIndex
CREATE INDEX "FreeZoneReview_doctorUserId_status_idx" ON "FreeZoneReview"("doctorUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DewormTarget_code_key" ON "DewormTarget"("code");

-- CreateIndex
CREATE INDEX "DewormTarget_status_sortOrder_idx" ON "DewormTarget"("status", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "DewormRule_code_key" ON "DewormRule"("code");

-- CreateIndex
CREATE INDEX "DewormRule_targetId_idx" ON "DewormRule"("targetId");

-- CreateIndex
CREATE INDEX "DewormRuleVersion_status_idx" ON "DewormRuleVersion"("status");

-- CreateIndex
CREATE UNIQUE INDEX "DewormRuleVersion_ruleId_versionNo_key" ON "DewormRuleVersion"("ruleId", "versionNo");

-- CreateIndex
CREATE INDEX "DewormSubjectSetup_customerId_idx" ON "DewormSubjectSetup"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "DewormSubjectSetup_subjectKind_subjectId_key" ON "DewormSubjectSetup"("subjectKind", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "DewormEvent_dedupeKey_key" ON "DewormEvent"("dedupeKey");

-- CreateIndex
CREATE INDEX "DewormEvent_subjectKind_subjectId_administeredOn_idx" ON "DewormEvent"("subjectKind", "subjectId", "administeredOn");

-- CreateIndex
CREATE INDEX "DewormEvent_customerId_idx" ON "DewormEvent"("customerId");

-- CreateIndex
CREATE INDEX "DewormEvent_targetId_idx" ON "DewormEvent"("targetId");

-- CreateIndex
CREATE INDEX "DewormEvent_productId_idx" ON "DewormEvent"("productId");

-- CreateIndex
CREATE INDEX "DewormPlan_customerId_status_idx" ON "DewormPlan"("customerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "DewormPlan_subjectKind_subjectId_versionNo_key" ON "DewormPlan"("subjectKind", "subjectId", "versionNo");

-- CreateIndex
CREATE INDEX "DewormPlanItem_planId_idx" ON "DewormPlanItem"("planId");

-- CreateIndex
CREATE INDEX "DewormPlanItem_targetId_idx" ON "DewormPlanItem"("targetId");

-- CreateIndex
CREATE INDEX "DewormPlanItem_productId_idx" ON "DewormPlanItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "DewormReminder_dedupeKey_key" ON "DewormReminder"("dedupeKey");

-- CreateIndex
CREATE INDEX "DewormReminder_status_scheduledFor_idx" ON "DewormReminder"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "DewormReminder_planItemId_idx" ON "DewormReminder"("planItemId");

-- CreateIndex
CREATE UNIQUE INDEX "DewormProduct_code_key" ON "DewormProduct"("code");

-- CreateIndex
CREATE INDEX "DewormProduct_companyId_idx" ON "DewormProduct"("companyId");

-- CreateIndex
CREATE INDEX "DewormProduct_verification_isActive_idx" ON "DewormProduct"("verification", "isActive");

-- CreateIndex
CREATE INDEX "MedicineQualityReport_companyId_status_createdAt_idx" ON "MedicineQualityReport"("companyId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "MedicineQualityReport_reporterUserId_idx" ON "MedicineQualityReport"("reporterUserId");

-- CreateIndex
CREATE INDEX "MedicineQualityReport_brandId_idx" ON "MedicineQualityReport"("brandId");

-- CreateIndex
CREATE INDEX "MedicineQualityReport_vaccineProductId_idx" ON "MedicineQualityReport"("vaccineProductId");

-- CreateIndex
CREATE INDEX "MedicineQualityReport_dewormProductId_idx" ON "MedicineQualityReport"("dewormProductId");

-- CreateIndex
CREATE UNIQUE INDEX "AnimalSpecies_code_key" ON "AnimalSpecies"("code");

-- CreateIndex
CREATE INDEX "AnimalSpecies_kind_sortOrder_idx" ON "AnimalSpecies"("kind", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "AnimalBreed_speciesId_code_key" ON "AnimalBreed"("speciesId", "code");

-- CreateIndex
CREATE INDEX "Animal_ownerId_status_idx" ON "Animal"("ownerId", "status");

-- CreateIndex
CREATE INDEX "Animal_farmId_idx" ON "Animal"("farmId");

-- CreateIndex
CREATE INDEX "Animal_shedId_idx" ON "Animal"("shedId");

-- CreateIndex
CREATE INDEX "Animal_speciesId_idx" ON "Animal"("speciesId");

-- CreateIndex
CREATE INDEX "Animal_deletedAt_idx" ON "Animal"("deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Animal_ownerId_tagNumber_key" ON "Animal"("ownerId", "tagNumber");

-- CreateIndex
CREATE INDEX "AnimalPhoto_animalId_angle_idx" ON "AnimalPhoto"("animalId", "angle");

-- CreateIndex
CREATE INDEX "AnimalMeasurement_animalId_measuredAt_idx" ON "AnimalMeasurement"("animalId", "measuredAt");

-- CreateIndex
CREATE INDEX "AnimalDailyCheckin_ownerId_dayKey_idx" ON "AnimalDailyCheckin"("ownerId", "dayKey");

-- CreateIndex
CREATE UNIQUE INDEX "AnimalDailyCheckin_animalId_dayKey_key" ON "AnimalDailyCheckin"("animalId", "dayKey");

-- CreateIndex
CREATE INDEX "AnimalAnalysis_animalId_createdAt_idx" ON "AnimalAnalysis"("animalId", "createdAt");

-- CreateIndex
CREATE INDEX "DewormProductPack_productId_idx" ON "DewormProductPack"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "DewormProductPack_productId_packType_quantity_unit_key" ON "DewormProductPack"("productId", "packType", "quantity", "unit");

-- CreateIndex
CREATE INDEX "DewormProductPrice_packId_effectiveFrom_idx" ON "DewormProductPrice"("packId", "effectiveFrom");

-- CreateIndex
CREATE UNIQUE INDEX "DewormProductPrice_packId_priceKind_effectiveFrom_key" ON "DewormProductPrice"("packId", "priceKind", "effectiveFrom");

-- CreateIndex
CREATE INDEX "ClinicalReviewer_domain_role_isActive_idx" ON "ClinicalReviewer"("domain", "role", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicalReviewer_userId_domain_role_key" ON "ClinicalReviewer"("userId", "domain", "role");

-- CreateIndex
CREATE INDEX "ClinicalVerificationEvent_domain_entityType_entityId_create_idx" ON "ClinicalVerificationEvent"("domain", "entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "ClinicalVerificationEvent_actorUserId_createdAt_idx" ON "ClinicalVerificationEvent"("actorUserId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PregnancyStageProfile_speciesCode_key" ON "PregnancyStageProfile"("speciesCode");

-- CreateIndex
CREATE UNIQUE INDEX "DewormSponsorList_genericKey_dosageForm_speciesFamily_key" ON "DewormSponsorList"("genericKey", "dosageForm", "speciesFamily");

-- CreateIndex
CREATE INDEX "DewormSponsorEntry_productId_idx" ON "DewormSponsorEntry"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "DewormSponsorEntry_listId_productId_key" ON "DewormSponsorEntry"("listId", "productId");

-- CreateIndex
CREATE INDEX "DewormSponsorEvent_genericKey_dosageForm_speciesFamily_crea_idx" ON "DewormSponsorEvent"("genericKey", "dosageForm", "speciesFamily", "createdAt");

-- CreateIndex
CREATE INDEX "DewormSponsorEvent_createdAt_idx" ON "DewormSponsorEvent"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PdCatalogProduct_code_key" ON "PdCatalogProduct"("code");

-- CreateIndex
CREATE INDEX "PdCatalogProduct_archivedAt_category_status_idx" ON "PdCatalogProduct"("archivedAt", "category", "status");

-- CreateIndex
CREATE INDEX "PdCatalogProduct_archivedAt_kind_idx" ON "PdCatalogProduct"("archivedAt", "kind");

-- CreateIndex
CREATE INDEX "PdCatalogProduct_archivedAt_vetStatus_idx" ON "PdCatalogProduct"("archivedAt", "vetStatus");

-- CreateIndex
CREATE INDEX "PdCatalogProduct_nameEn_idx" ON "PdCatalogProduct"("nameEn");

-- CreateIndex
CREATE INDEX "PdCatalogProduct_updatedAt_idx" ON "PdCatalogProduct"("updatedAt");

-- CreateIndex
CREATE INDEX "PdCatalogProductAudit_productCode_createdAt_idx" ON "PdCatalogProductAudit"("productCode", "createdAt");

-- CreateIndex
CREATE INDEX "PdCatalogProductAudit_createdAt_idx" ON "PdCatalogProductAudit"("createdAt");

-- CreateIndex
CREATE INDEX "PdCatalogProductMedia_productCode_sortOrder_idx" ON "PdCatalogProductMedia"("productCode", "sortOrder");

-- CreateIndex
CREATE INDEX "PdCatalogProductMedia_fileId_idx" ON "PdCatalogProductMedia"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "PdProductOrder_orderNo_key" ON "PdProductOrder"("orderNo");

-- CreateIndex
CREATE INDEX "PdProductOrder_status_createdAt_idx" ON "PdProductOrder"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PdProductOrder_userId_createdAt_idx" ON "PdProductOrder"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PdProductOrder_productCode_idx" ON "PdProductOrder"("productCode");

-- CreateIndex
CREATE INDEX "FarmFeedStock_customerId_isActive_idx" ON "FarmFeedStock"("customerId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "FarmFeedStock_customerId_feedCode_key" ON "FarmFeedStock"("customerId", "feedCode");

-- CreateIndex
CREATE INDEX "FarmFeedLedger_customerId_occurredOn_idx" ON "FarmFeedLedger"("customerId", "occurredOn");

-- CreateIndex
CREATE INDEX "FarmFeedLedger_stockId_occurredOn_idx" ON "FarmFeedLedger"("stockId", "occurredOn");

-- CreateIndex
CREATE UNIQUE INDEX "FarmFeedLedger_customerId_idempotencyKey_key" ON "FarmFeedLedger"("customerId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "AnimalStageEvent_animalId_setOn_idx" ON "AnimalStageEvent"("animalId", "setOn");

-- CreateIndex
CREATE INDEX "FarmDailyLog_farmId_loggedOn_idx" ON "FarmDailyLog"("farmId", "loggedOn");

-- CreateIndex
CREATE INDEX "FarmDailyLog_animalId_idx" ON "FarmDailyLog"("animalId");

-- CreateIndex
CREATE INDEX "FarmChangeRequest_farmId_status_idx" ON "FarmChangeRequest"("farmId", "status");

-- CreateIndex
CREATE INDEX "FarmLedgerEntry_farmId_occurredOn_idx" ON "FarmLedgerEntry"("farmId", "occurredOn");

-- CreateIndex
CREATE INDEX "FarmLedgerEntry_farmId_category_idx" ON "FarmLedgerEntry"("farmId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "FarmLedgerEntry_farmId_sourceKey_key" ON "FarmLedgerEntry"("farmId", "sourceKey");

-- CreateIndex
CREATE INDEX "FarmAttendance_farmId_day_idx" ON "FarmAttendance"("farmId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "FarmAttendance_memberId_day_key" ON "FarmAttendance"("memberId", "day");

-- CreateIndex
CREATE INDEX "FarmPayrollPayment_farmId_month_idx" ON "FarmPayrollPayment"("farmId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "FarmPayrollPayment_memberId_month_key" ON "FarmPayrollPayment"("memberId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "FarmDayClose_farmId_day_key" ON "FarmDayClose"("farmId", "day");

-- CreateIndex
CREATE INDEX "FeedIngredientSpec_ingredientCode_status_idx" ON "FeedIngredientSpec"("ingredientCode", "status");

-- CreateIndex
CREATE UNIQUE INDEX "FeedIngredientSpec_ingredientCode_scope_supplierCode_batchK_key" ON "FeedIngredientSpec"("ingredientCode", "scope", "supplierCode", "batchKey");

-- CreateIndex
CREATE INDEX "TelemedConsultation_doctorUserId_status_idx" ON "TelemedConsultation"("doctorUserId", "status");

-- CreateIndex
CREATE INDEX "TelemedConsultation_patientUserId_status_idx" ON "TelemedConsultation"("patientUserId", "status");

-- CreateIndex
CREATE INDEX "TelemedConsultation_status_respondBy_idx" ON "TelemedConsultation"("status", "respondBy");

-- CreateIndex
CREATE INDEX "TelemedConsultation_scheduledStart_idx" ON "TelemedConsultation"("scheduledStart");

-- CreateIndex
CREATE INDEX "TelemedConsultation_intakeAnimalId_idx" ON "TelemedConsultation"("intakeAnimalId");

-- CreateIndex
CREATE INDEX "TelemedConsultationEvent_consultationId_createdAt_idx" ON "TelemedConsultationEvent"("consultationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPayment_consultationId_key" ON "TelemedPayment"("consultationId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPayment_merchantTransactionId_key" ON "TelemedPayment"("merchantTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPayment_idempotencyKey_key" ON "TelemedPayment"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TelemedPayment_status_idx" ON "TelemedPayment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPaymentTransaction_paymentId_kind_externalEventId_key" ON "TelemedPaymentTransaction"("paymentId", "kind", "externalEventId");

-- CreateIndex
CREATE INDEX "TelemedLedgerEntry_journalId_idx" ON "TelemedLedgerEntry"("journalId");

-- CreateIndex
CREATE INDEX "TelemedLedgerEntry_account_createdAt_idx" ON "TelemedLedgerEntry"("account", "createdAt");

-- CreateIndex
CREATE INDEX "TelemedLedgerEntry_paymentId_idx" ON "TelemedLedgerEntry"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedDoctorEarning_consultationId_key" ON "TelemedDoctorEarning"("consultationId");

-- CreateIndex
CREATE INDEX "TelemedDoctorEarning_doctorUserId_status_idx" ON "TelemedDoctorEarning"("doctorUserId", "status");

-- CreateIndex
CREATE INDEX "TelemedDoctorEarning_status_disputeWindowEndsAt_idx" ON "TelemedDoctorEarning"("status", "disputeWindowEndsAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedDoctorPayout_idempotencyKey_key" ON "TelemedDoctorPayout"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TelemedDoctorPayout_status_idx" ON "TelemedDoctorPayout"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedDoctorPayout_doctorUserId_periodYear_periodMonth_key" ON "TelemedDoctorPayout"("doctorUserId", "periodYear", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedVideoCall_roomName_key" ON "TelemedVideoCall"("roomName");

-- CreateIndex
CREATE INDEX "TelemedVideoCall_consultationId_idx" ON "TelemedVideoCall"("consultationId");

-- CreateIndex
CREATE INDEX "TelemedVideoCall_status_idx" ON "TelemedVideoCall"("status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedVideoCallEvent_externalEventId_key" ON "TelemedVideoCallEvent"("externalEventId");

-- CreateIndex
CREATE INDEX "TelemedVideoCallEvent_callId_occurredAt_idx" ON "TelemedVideoCallEvent"("callId", "occurredAt");

-- CreateIndex
CREATE INDEX "TelemedPayoutAccount_doctorUserId_disabledAt_idx" ON "TelemedPayoutAccount"("doctorUserId", "disabledAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedConversation_serviceRequestId_key" ON "TelemedConversation"("serviceRequestId");

-- CreateIndex
CREATE INDEX "TelemedConversation_patientUserId_updatedAt_idx" ON "TelemedConversation"("patientUserId", "updatedAt");

-- CreateIndex
CREATE INDEX "TelemedConversation_doctorUserId_updatedAt_idx" ON "TelemedConversation"("doctorUserId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedMessage_attachmentId_key" ON "TelemedMessage"("attachmentId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedMessage_conversationId_seq_key" ON "TelemedMessage"("conversationId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedMessage_senderUserId_clientMsgId_key" ON "TelemedMessage"("senderUserId", "clientMsgId");

-- CreateIndex
CREATE INDEX "ChatMute_mutedUserId_idx" ON "ChatMute"("mutedUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMute_muterUserId_mutedUserId_key" ON "ChatMute"("muterUserId", "mutedUserId");

-- CreateIndex
CREATE INDEX "ChatBlock_blockedUserId_idx" ON "ChatBlock"("blockedUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatBlock_blockerUserId_blockedUserId_key" ON "ChatBlock"("blockerUserId", "blockedUserId");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPrescription_serial_key" ON "TelemedPrescription"("serial");

-- CreateIndex
CREATE INDEX "TelemedPrescription_consultationId_status_idx" ON "TelemedPrescription"("consultationId", "status");

-- CreateIndex
CREATE INDEX "TelemedPrescription_patientUserId_status_submittedAt_idx" ON "TelemedPrescription"("patientUserId", "status", "submittedAt");

-- CreateIndex
CREATE INDEX "TelemedPrescription_doctorUserId_status_updatedAt_idx" ON "TelemedPrescription"("doctorUserId", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedPrescription_consultationId_version_key" ON "TelemedPrescription"("consultationId", "version");

-- CreateIndex
CREATE INDEX "TelemedQuestionnaire_consultationId_createdAt_idx" ON "TelemedQuestionnaire"("consultationId", "createdAt");

-- CreateIndex
CREATE INDEX "TelemedQuestionnaire_patientUserId_status_idx" ON "TelemedQuestionnaire"("patientUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedQuestionCategory_code_key" ON "TelemedQuestionCategory"("code");

-- CreateIndex
CREATE INDEX "TelemedQuestionCategory_isActive_sortOrder_idx" ON "TelemedQuestionCategory"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedQuestionItem_code_key" ON "TelemedQuestionItem"("code");

-- CreateIndex
CREATE INDEX "TelemedQuestionItem_categoryId_isActive_sortOrder_idx" ON "TelemedQuestionItem"("categoryId", "isActive", "sortOrder");

-- CreateIndex
CREATE INDEX "TelemedQuestionSet_isActive_sortOrder_idx" ON "TelemedQuestionSet"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedSpeciesGroup_code_key" ON "TelemedSpeciesGroup"("code");

-- CreateIndex
CREATE INDEX "TelemedSpeciesGroup_isActive_sortOrder_idx" ON "TelemedSpeciesGroup"("isActive", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "TelemedClinicalTerm_code_key" ON "TelemedClinicalTerm"("code");

-- CreateIndex
CREATE INDEX "TelemedClinicalTerm_kind_isActive_sortOrder_idx" ON "TelemedClinicalTerm"("kind", "isActive", "sortOrder");

-- CreateIndex
CREATE INDEX "CatalogImportBatch_kind_status_idx" ON "CatalogImportBatch"("kind", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogImportBatch_kind_checksum_key" ON "CatalogImportBatch"("kind", "checksum");

-- CreateIndex
CREATE INDEX "CatalogStagingCategory_batchId_parentCode_idx" ON "CatalogStagingCategory"("batchId", "parentCode");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogStagingCategory_batchId_code_key" ON "CatalogStagingCategory"("batchId", "code");

-- CreateIndex
CREATE INDEX "CatalogStagingProduct_batchId_categoryCode_idx" ON "CatalogStagingProduct"("batchId", "categoryCode");

-- CreateIndex
CREATE INDEX "CatalogStagingProduct_batchId_reviewState_idx" ON "CatalogStagingProduct"("batchId", "reviewState");

-- CreateIndex
CREATE INDEX "CatalogStagingProduct_code_idx" ON "CatalogStagingProduct"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogStagingProduct_batchId_code_key" ON "CatalogStagingProduct"("batchId", "code");

-- CreateIndex
CREATE INDEX "CatalogStagingMedicine_batchId_originTag_idx" ON "CatalogStagingMedicine"("batchId", "originTag");

-- CreateIndex
CREATE INDEX "CatalogStagingMedicine_batchId_genericCode_idx" ON "CatalogStagingMedicine"("batchId", "genericCode");

-- CreateIndex
CREATE INDEX "CatalogStagingMedicine_batchId_reviewState_idx" ON "CatalogStagingMedicine"("batchId", "reviewState");

-- CreateIndex
CREATE INDEX "CatalogStagingMedicine_code_idx" ON "CatalogStagingMedicine"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogStagingMedicine_batchId_code_key" ON "CatalogStagingMedicine"("batchId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMedicineGeneric_code_key" ON "CatalogMedicineGeneric"("code");

-- CreateIndex
CREATE INDEX "CatalogMedicineGeneric_refStatus_idx" ON "CatalogMedicineGeneric"("refStatus");

-- CreateIndex
CREATE INDEX "CatalogMedicineGeneric_name_idx" ON "CatalogMedicineGeneric"("name");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMedicine_code_key" ON "CatalogMedicine"("code");

-- CreateIndex
CREATE INDEX "CatalogMedicine_genericId_idx" ON "CatalogMedicine"("genericId");

-- CreateIndex
CREATE INDEX "CatalogMedicine_categoryCode_idx" ON "CatalogMedicine"("categoryCode");

-- CreateIndex
CREATE INDEX "CatalogMedicine_originTag_idx" ON "CatalogMedicine"("originTag");

-- CreateIndex
CREATE INDEX "CatalogMedicine_brandName_idx" ON "CatalogMedicine"("brandName");

-- CreateIndex
CREATE INDEX "CatalogMedicine_reviewStatus_idx" ON "CatalogMedicine"("reviewStatus");

-- CreateIndex
CREATE INDEX "CatalogMedicine_companyId_idx" ON "CatalogMedicine"("companyId");

-- CreateIndex
CREATE INDEX "CatalogMedicine_productType_idx" ON "CatalogMedicine"("productType");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMedicineCompany_code_key" ON "CatalogMedicineCompany"("code");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMedicineCompany_name_key" ON "CatalogMedicineCompany"("name");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogMedicineVariant_code_key" ON "CatalogMedicineVariant"("code");

-- CreateIndex
CREATE INDEX "CatalogMedicineVariant_medicineId_idx" ON "CatalogMedicineVariant"("medicineId");

-- CreateIndex
CREATE INDEX "CatalogMedicineVariant_sourceSite_sourceProductId_idx" ON "CatalogMedicineVariant"("sourceSite", "sourceProductId");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogProductCategory_code_key" ON "CatalogProductCategory"("code");

-- CreateIndex
CREATE INDEX "CatalogProductCategory_parentId_sortOrder_idx" ON "CatalogProductCategory"("parentId", "sortOrder");

-- CreateIndex
CREATE INDEX "CatalogProductCategoryLink_categoryId_idx" ON "CatalogProductCategoryLink"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogProduct_code_key" ON "CatalogProduct"("code");

-- CreateIndex
CREATE INDEX "CatalogProduct_categoryId_idx" ON "CatalogProduct"("categoryId");

-- CreateIndex
CREATE INDEX "CatalogProduct_brandId_idx" ON "CatalogProduct"("brandId");

-- CreateIndex
CREATE INDEX "CatalogProduct_nameEn_idx" ON "CatalogProduct"("nameEn");

-- CreateIndex
CREATE INDEX "CatalogProduct_brand_idx" ON "CatalogProduct"("brand");

-- CreateIndex
CREATE INDEX "CatalogProduct_archivedAt_idx" ON "CatalogProduct"("archivedAt");

-- CreateIndex
CREATE INDEX "CatalogProduct_needsReview_idx" ON "CatalogProduct"("needsReview");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogProductVariant_code_key" ON "CatalogProductVariant"("code");

-- CreateIndex
CREATE INDEX "CatalogProductVariant_productId_idx" ON "CatalogProductVariant"("productId");

-- CreateIndex
CREATE INDEX "CatalogProductSource_siteName_idx" ON "CatalogProductSource"("siteName");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogProductSource_productId_url_key" ON "CatalogProductSource"("productId", "url");

-- CreateIndex
CREATE INDEX "CatalogProductPrice_sourceId_recordedAt_idx" ON "CatalogProductPrice"("sourceId", "recordedAt");

-- CreateIndex
CREATE INDEX "CatalogProductImage_productId_sortOrder_idx" ON "CatalogProductImage"("productId", "sortOrder");

-- CreateIndex
CREATE INDEX "CatalogProductAudit_productId_createdAt_idx" ON "CatalogProductAudit"("productId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CatalogBrand_nameKey_key" ON "CatalogBrand"("nameKey");

-- CreateIndex
CREATE INDEX "CatalogBrand_isActive_idx" ON "CatalogBrand"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_vetCompanyId_key" ON "Organization"("vetCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_catalogCompanyId_key" ON "Organization"("catalogCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_semenProviderId_key" ON "Organization"("semenProviderId");

-- CreateIndex
CREATE INDEX "Organization_type_status_idx" ON "Organization"("type", "status");

-- CreateIndex
CREATE INDEX "OrganizationMember_userId_idx" ON "OrganizationMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationMember_organizationId_userId_key" ON "OrganizationMember"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationInvite_tokenHash_key" ON "OrganizationInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "OrganizationInvite_organizationId_idx" ON "OrganizationInvite"("organizationId");

-- CreateIndex
CREATE INDEX "OrganizationInvite_email_idx" ON "OrganizationInvite"("email");

-- CreateIndex
CREATE INDEX "OrgLoginChallenge_userId_createdAt_idx" ON "OrgLoginChallenge"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "DataAccessGrant_organizationId_dataset_level_idx" ON "DataAccessGrant"("organizationId", "dataset", "level");

-- CreateIndex
CREATE INDEX "DataAccessGrant_validUntil_idx" ON "DataAccessGrant"("validUntil");

-- CreateIndex
CREATE INDEX "AdminAuditEvent_actorUserId_createdAt_idx" ON "AdminAuditEvent"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAuditEvent_targetType_targetId_idx" ON "AdminAuditEvent"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "AdminAuditEvent_action_createdAt_idx" ON "AdminAuditEvent"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AdminAuditEvent_organizationId_createdAt_idx" ON "AdminAuditEvent"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "PortalAccessEvent_organizationId_createdAt_idx" ON "PortalAccessEvent"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "PortalAccessEvent_userId_kind_createdAt_idx" ON "PortalAccessEvent"("userId", "kind", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DiseaseCatalog_code_key" ON "DiseaseCatalog"("code");

-- CreateIndex
CREATE INDEX "DiseaseCatalog_isActive_category_idx" ON "DiseaseCatalog"("isActive", "category");

-- CreateIndex
CREATE INDEX "UnmatchedTerm_kind_status_count_idx" ON "UnmatchedTerm"("kind", "status", "count");

-- CreateIndex
CREATE UNIQUE INDEX "UnmatchedTerm_kind_normalizedText_key" ON "UnmatchedTerm"("kind", "normalizedText");

-- CreateIndex
CREATE INDEX "SemenBull_semenProviderId_nationalRegistrationNo_idx" ON "SemenBull"("semenProviderId", "nationalRegistrationNo");

-- CreateIndex
CREATE INDEX "SemenBull_status_idx" ON "SemenBull"("status");

-- CreateIndex
CREATE INDEX "SemenBull_needsHumanReview_idx" ON "SemenBull"("needsHumanReview");

-- CreateIndex
CREATE UNIQUE INDEX "SemenBull_semenProviderId_code_key" ON "SemenBull"("semenProviderId", "code");

-- CreateIndex
CREATE INDEX "SemenBatch_status_idx" ON "SemenBatch"("status");

-- CreateIndex
CREATE INDEX "SemenBatch_bullId_idx" ON "SemenBatch"("bullId");

-- CreateIndex
CREATE UNIQUE INDEX "SemenBatch_semenProviderId_batchNo_key" ON "SemenBatch"("semenProviderId", "batchNo");

-- CreateIndex
CREATE UNIQUE INDEX "SemenStockMovement_idempotencyKey_key" ON "SemenStockMovement"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SemenStockMovement_inventoryId_createdAt_idx" ON "SemenStockMovement"("inventoryId", "createdAt");

-- CreateIndex
CREATE INDEX "SemenStockMovement_batchId_createdAt_idx" ON "SemenStockMovement"("batchId", "createdAt");

-- CreateIndex
CREATE INDEX "SemenStockMovement_referenceType_referenceId_idx" ON "SemenStockMovement"("referenceType", "referenceId");

-- CreateIndex
CREATE UNIQUE INDEX "SemenStockAlert_dedupeKey_key" ON "SemenStockAlert"("dedupeKey");

-- CreateIndex
CREATE INDEX "SemenStockAlert_targetUserId_state_createdAt_idx" ON "SemenStockAlert"("targetUserId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "SemenStockAlert_organizationId_state_createdAt_idx" ON "SemenStockAlert"("organizationId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "SemenChangeRequest_organizationId_status_createdAt_idx" ON "SemenChangeRequest"("organizationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "SemenChangeRequest_targetType_targetId_status_idx" ON "SemenChangeRequest"("targetType", "targetId", "status");

-- CreateIndex
CREATE INDEX "AiPregnancyCheck_aiServiceRecordId_checkedOn_idx" ON "AiPregnancyCheck"("aiServiceRecordId", "checkedOn");

-- CreateIndex
CREATE INDEX "AggMedicineUsage_brandId_periodMonth_idx" ON "AggMedicineUsage"("brandId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "AggMedicineUsage_periodMonth_upazilaKey_speciesGroup_brandI_key" ON "AggMedicineUsage"("periodMonth", "upazilaKey", "speciesGroup", "brandId");

-- CreateIndex
CREATE INDEX "AggSemenUsage_providerId_periodMonth_idx" ON "AggSemenUsage"("providerId", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "AggSemenUsage_periodMonth_upazilaKey_breedKey_providerId_bu_key" ON "AggSemenUsage"("periodMonth", "upazilaKey", "breedKey", "providerId", "bullId");

-- CreateIndex
CREATE INDEX "AggDiseaseDx_diseaseCode_weekStart_idx" ON "AggDiseaseDx"("diseaseCode", "weekStart");

-- CreateIndex
CREATE UNIQUE INDEX "AggDiseaseDx_weekStart_upazilaKey_speciesGroup_diseaseCode__key" ON "AggDiseaseDx"("weekStart", "upazilaKey", "speciesGroup", "diseaseCode", "certainty");

-- CreateIndex
CREATE INDEX "CouncilRegistryEntry_organizationId_matchStatus_idx" ON "CouncilRegistryEntry"("organizationId", "matchStatus");

-- CreateIndex
CREATE INDEX "CouncilRegistryEntry_licenseNumber_idx" ON "CouncilRegistryEntry"("licenseNumber");

-- CreateIndex
CREATE INDEX "CouncilCase_organizationId_status_idx" ON "CouncilCase"("organizationId", "status");

-- CreateIndex
CREATE INDEX "CouncilCase_doctorId_idx" ON "CouncilCase"("doctorId");

-- AddForeignKey
ALTER TABLE "user_devices" ADD CONSTRAINT "user_devices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "user_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "user_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "user_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminProfile" ADD CONSTRAINT "AdminProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorProfile" ADD CONSTRAINT "DoctorProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfile" ADD CONSTRAINT "AiTechnicianProfile_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "District"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfile" ADD CONSTRAINT "AiTechnicianProfile_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfile" ADD CONSTRAINT "AiTechnicianProfile_unionId_fkey" FOREIGN KEY ("unionId") REFERENCES "Union"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfile" ADD CONSTRAINT "AiTechnicianProfile_upazilaId_fkey" FOREIGN KEY ("upazilaId") REFERENCES "Upazila"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfile" ADD CONSTRAINT "AiTechnicianProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProfile" ADD CONSTRAINT "CustomerProfile_primaryVillageId_fkey" FOREIGN KEY ("primaryVillageId") REFERENCES "Village"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerProfile" ADD CONSTRAINT "CustomerProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "District" ADD CONSTRAINT "District_divisionId_fkey" FOREIGN KEY ("divisionId") REFERENCES "Division"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Upazila" ADD CONSTRAINT "Upazila_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "District"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Union" ADD CONSTRAINT "Union_upazilaId_fkey" FOREIGN KEY ("upazilaId") REFERENCES "Upazila"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Village" ADD CONSTRAINT "Village_unionId_fkey" FOREIGN KEY ("unionId") REFERENCES "Union"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Area" ADD CONSTRAINT "Area_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Area"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorServiceArea" ADD CONSTRAINT "DoctorServiceArea_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorServiceArea" ADD CONSTRAINT "DoctorServiceArea_villageId_fkey" FOREIGN KEY ("villageId") REFERENCES "Village"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianServiceArea" ADD CONSTRAINT "AiTechnicianServiceArea_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianServiceArea" ADD CONSTRAINT "AiTechnicianServiceArea_villageId_fkey" FOREIGN KEY ("villageId") REFERENCES "Village"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorProfileArea" ADD CONSTRAINT "DoctorProfileArea_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorProfileArea" ADD CONSTRAINT "DoctorProfileArea_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfileArea" ADD CONSTRAINT "AiTechnicianProfileArea_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfileArea" ADD CONSTRAINT "AiTechnicianProfileArea_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorProfileServiceCategory" ADD CONSTRAINT "DoctorProfileServiceCategory_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorProfileServiceCategory" ADD CONSTRAINT "DoctorProfileServiceCategory_serviceCategoryId_fkey" FOREIGN KEY ("serviceCategoryId") REFERENCES "ServiceCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfileServiceCategory" ADD CONSTRAINT "AiTechnicianProfileServiceCategory_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianProfileServiceCategory" ADD CONSTRAINT "AiTechnicianProfileServiceCategory_serviceCategoryId_fkey" FOREIGN KEY ("serviceCategoryId") REFERENCES "ServiceCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianDivisionServiceArea" ADD CONSTRAINT "AiTechnicianDivisionServiceArea_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianDivisionServiceArea" ADD CONSTRAINT "AiTechnicianDivisionServiceArea_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "District"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianDivisionServiceArea" ADD CONSTRAINT "AiTechnicianDivisionServiceArea_unionId_fkey" FOREIGN KEY ("unionId") REFERENCES "Union"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianDivisionServiceArea" ADD CONSTRAINT "AiTechnicianDivisionServiceArea_upazilaId_fkey" FOREIGN KEY ("upazilaId") REFERENCES "Upazila"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianDocument" ADD CONSTRAINT "AiTechnicianDocument_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianDocument" ADD CONSTRAINT "AiTechnicianDocument_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadedFile" ADD CONSTRAINT "UploadedFile_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenProvider" ADD CONSTRAINT "SemenProvider_logoUploadedFileId_fkey" FOREIGN KEY ("logoUploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenServiceTemplate" ADD CONSTRAINT "SemenServiceTemplate_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenServiceTemplate" ADD CONSTRAINT "SemenServiceTemplate_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenServiceTemplateBreedMix" ADD CONSTRAINT "SemenServiceTemplateBreedMix_breedId_fkey" FOREIGN KEY ("breedId") REFERENCES "LivestockBreed"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenServiceTemplateBreedMix" ADD CONSTRAINT "SemenServiceTemplateBreedMix_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "SemenServiceTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenServiceTemplateMedia" ADD CONSTRAINT "SemenServiceTemplateMedia_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "SemenServiceTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenServiceTemplateMedia" ADD CONSTRAINT "SemenServiceTemplateMedia_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianService" ADD CONSTRAINT "AiTechnicianService_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianService" ADD CONSTRAINT "AiTechnicianService_semenServiceTemplateId_fkey" FOREIGN KEY ("semenServiceTemplateId") REFERENCES "SemenServiceTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianSemenInventory" ADD CONSTRAINT "TechnicianSemenInventory_aiTechnicianServiceId_fkey" FOREIGN KEY ("aiTechnicianServiceId") REFERENCES "AiTechnicianService"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianSemenInventory" ADD CONSTRAINT "TechnicianSemenInventory_semenBatchId_fkey" FOREIGN KEY ("semenBatchId") REFERENCES "SemenBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRequest" ADD CONSTRAINT "AiServiceRequest_customerUserId_fkey" FOREIGN KEY ("customerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRequest" ADD CONSTRAINT "AiServiceRequest_linkedServiceRequestId_fkey" FOREIGN KEY ("linkedServiceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRequest" ADD CONSTRAINT "AiServiceRequest_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "AiTechnicianService"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRequest" ADD CONSTRAINT "AiServiceRequest_technicianProfileId_fkey" FOREIGN KEY ("technicianProfileId") REFERENCES "AiTechnicianProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_aiServiceRequestId_fkey" FOREIGN KEY ("aiServiceRequestId") REFERENCES "AiServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_customerUserId_fkey" FOREIGN KEY ("customerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_technicianProfileId_fkey" FOREIGN KEY ("technicianProfileId") REFERENCES "AiTechnicianProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiServiceRecord" ADD CONSTRAINT "AiServiceRecord_semenBatchId_fkey" FOREIGN KEY ("semenBatchId") REFERENCES "SemenBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianReview" ADD CONSTRAINT "AiTechnicianReview_aiServiceRequestId_fkey" FOREIGN KEY ("aiServiceRequestId") REFERENCES "AiServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianReview" ADD CONSTRAINT "AiTechnicianReview_customerUserId_fkey" FOREIGN KEY ("customerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianReview" ADD CONSTRAINT "AiTechnicianReview_technicianProfileId_fkey" FOREIGN KEY ("technicianProfileId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianComplaint" ADD CONSTRAINT "AiTechnicianComplaint_aiServiceRequestId_fkey" FOREIGN KEY ("aiServiceRequestId") REFERENCES "AiServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianComplaint" ADD CONSTRAINT "AiTechnicianComplaint_customerUserId_fkey" FOREIGN KEY ("customerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTechnicianComplaint" ADD CONSTRAINT "AiTechnicianComplaint_technicianProfileId_fkey" FOREIGN KEY ("technicianProfileId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FatteningBatch" ADD CONSTRAINT "FatteningBatch_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchFeedPlan" ADD CONSTRAINT "BatchFeedPlan_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BatchFeedPlan" ADD CONSTRAINT "BatchFeedPlan_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "FatteningBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeightRecord" ADD CONSTRAINT "WeightRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeightRecord" ADD CONSTRAINT "WeightRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WeightRecord" ADD CONSTRAINT "WeightRecord_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "FatteningBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FatteningBatchAnimal" ADD CONSTRAINT "FatteningBatchAnimal_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "FatteningBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FatteningBatchAnimal" ADD CONSTRAINT "FatteningBatchAnimal_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FatteningBatchRoi" ADD CONSTRAINT "FatteningBatchRoi_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FatteningBatchRoi" ADD CONSTRAINT "FatteningBatchRoi_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "FatteningBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_assignedAiTechnicianId_fkey" FOREIGN KEY ("assignedAiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_assignedDoctorId_fkey" FOREIGN KEY ("assignedDoctorId") REFERENCES "DoctorProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_serviceCategoryId_fkey" FOREIGN KEY ("serviceCategoryId") REFERENCES "ServiceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequest" ADD CONSTRAINT "ServiceRequest_villageId_fkey" FOREIGN KEY ("villageId") REFERENCES "Village"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentRecord" ADD CONSTRAINT "TreatmentRecord_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentRecord" ADD CONSTRAINT "TreatmentRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentRecord" ADD CONSTRAINT "TreatmentRecord_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentRecord" ADD CONSTRAINT "TreatmentRecord_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentWorkflow" ADD CONSTRAINT "TreatmentWorkflow_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentWorkflow" ADD CONSTRAINT "TreatmentWorkflow_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentWorkflow" ADD CONSTRAINT "TreatmentWorkflow_treatmentCaseId_fkey" FOREIGN KEY ("treatmentCaseId") REFERENCES "TreatmentRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentConsultation" ADD CONSTRAINT "TreatmentConsultation_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentConsultation" ADD CONSTRAINT "TreatmentConsultation_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentConsultation" ADD CONSTRAINT "TreatmentConsultation_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "TreatmentWorkflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentFollowup" ADD CONSTRAINT "TreatmentFollowup_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentFollowup" ADD CONSTRAINT "TreatmentFollowup_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentFollowup" ADD CONSTRAINT "TreatmentFollowup_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "TreatmentWorkflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentNote" ADD CONSTRAINT "TreatmentNote_authorDoctorId_fkey" FOREIGN KEY ("authorDoctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentNote" ADD CONSTRAINT "TreatmentNote_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TreatmentNote" ADD CONSTRAINT "TreatmentNote_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "TreatmentWorkflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAssistantSession" ADD CONSTRAINT "AiAssistantSession_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAssistantSession" ADD CONSTRAINT "AiAssistantSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAssistantMessage" ADD CONSTRAINT "AiAssistantMessage_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiAssistantSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAssistantMemory" ADD CONSTRAINT "AiAssistantMemory_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiAssistantSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiTriageRecord" ADD CONSTRAINT "AiTriageRecord_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiAssistantSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiEscalationRecord" ADD CONSTRAINT "AiEscalationRecord_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiAssistantSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSafetyAuditLog" ADD CONSTRAINT "AiSafetyAuditLog_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "AiAssistantSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiGovernanceStateHistory" ADD CONSTRAINT "AiGovernanceStateHistory_stateId_fkey" FOREIGN KEY ("stateId") REFERENCES "AiGovernanceState"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceSession" ADD CONSTRAINT "VoiceSession_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceSession" ADD CONSTRAINT "VoiceSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceTranscript" ADD CONSTRAINT "VoiceTranscript_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "VoiceSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoiceNavigationEvent" ADD CONSTRAINT "VoiceNavigationEvent_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "VoiceSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineSyncSession" ADD CONSTRAINT "OfflineSyncSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineSyncItem" ADD CONSTRAINT "OfflineSyncItem_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "OfflineSyncSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineSyncItem" ADD CONSTRAINT "OfflineSyncItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineLeadDraft" ADD CONSTRAINT "OfflineLeadDraft_serverLeadId_fkey" FOREIGN KEY ("serverLeadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineLeadDraft" ADD CONSTRAINT "OfflineLeadDraft_syncItemId_fkey" FOREIGN KEY ("syncItemId") REFERENCES "OfflineSyncItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineLeadDraft" ADD CONSTRAINT "OfflineLeadDraft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineConflictRecord" ADD CONSTRAINT "OfflineConflictRecord_syncItemId_fkey" FOREIGN KEY ("syncItemId") REFERENCES "OfflineSyncItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineConflictRecord" ADD CONSTRAINT "OfflineConflictRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceRequestTimelineEvent" ADD CONSTRAINT "ServiceRequestTimelineEvent_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadActivity" ADD CONSTRAINT "LeadActivity_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrescriptionItem" ADD CONSTRAINT "PrescriptionItem_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "Prescription"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingRecord" ADD CONSTRAINT "BillingRecord_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingRecord" ADD CONSTRAINT "BillingRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingRecord" ADD CONSTRAINT "BillingRecord_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingRecord" ADD CONSTRAINT "BillingRecord_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingRecord" ADD CONSTRAINT "BillingRecord_treatmentCaseId_fkey" FOREIGN KEY ("treatmentCaseId") REFERENCES "TreatmentRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_billingRecordId_fkey" FOREIGN KEY ("billingRecordId") REFERENCES "BillingRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPost" ADD CONSTRAINT "ContentPost_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPost" ADD CONSTRAINT "ContentPost_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ContentCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_adminAssigneeId_fkey" FOREIGN KEY ("adminAssigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_aiTechnicianId_fkey" FOREIGN KEY ("aiTechnicianId") REFERENCES "AiTechnicianProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_billingRecordId_fkey" FOREIGN KEY ("billingRecordId") REFERENCES "BillingRecord"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "DoctorProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Complaint" ADD CONSTRAINT "Complaint_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationSettings" ADD CONSTRAINT "NotificationSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MobileUserSettings" ADD CONSTRAINT "MobileUserSettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalConsentEvent" ADD CONSTRAINT "LegalConsentEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstance" ADD CONSTRAINT "ServiceInstance_aiTechnicianProfileId_fkey" FOREIGN KEY ("aiTechnicianProfileId") REFERENCES "AiTechnicianProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstance" ADD CONSTRAINT "ServiceInstance_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "ServiceInstance"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstance" ADD CONSTRAINT "ServiceInstance_lastReviewedById_fkey" FOREIGN KEY ("lastReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstance" ADD CONSTRAINT "ServiceInstance_publishedAiTechnicianServiceId_fkey" FOREIGN KEY ("publishedAiTechnicianServiceId") REFERENCES "AiTechnicianService"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstance" ADD CONSTRAINT "ServiceInstance_semenServiceTemplateId_fkey" FOREIGN KEY ("semenServiceTemplateId") REFERENCES "SemenServiceTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceMedia" ADD CONSTRAINT "ServiceInstanceMedia_serviceInstanceId_fkey" FOREIGN KEY ("serviceInstanceId") REFERENCES "ServiceInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceMedia" ADD CONSTRAINT "ServiceInstanceMedia_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceStatusLog" ADD CONSTRAINT "ServiceInstanceStatusLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceStatusLog" ADD CONSTRAINT "ServiceInstanceStatusLog_serviceInstanceId_fkey" FOREIGN KEY ("serviceInstanceId") REFERENCES "ServiceInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceReview" ADD CONSTRAINT "ServiceInstanceReview_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceReview" ADD CONSTRAINT "ServiceInstanceReview_serviceInstanceId_fkey" FOREIGN KEY ("serviceInstanceId") REFERENCES "ServiceInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstancePublishLog" ADD CONSTRAINT "ServiceInstancePublishLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstancePublishLog" ADD CONSTRAINT "ServiceInstancePublishLog_serviceInstanceId_fkey" FOREIGN KEY ("serviceInstanceId") REFERENCES "ServiceInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceAuditEvent" ADD CONSTRAINT "ServiceInstanceAuditEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceInstanceAuditEvent" ADD CONSTRAINT "ServiceInstanceAuditEvent_serviceInstanceId_fkey" FOREIGN KEY ("serviceInstanceId") REFERENCES "ServiceInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthAuditEvent" ADD CONSTRAINT "AuthAuditEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAcceptanceEvent" ADD CONSTRAINT "LegalAcceptanceEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LegalAcceptanceEvent" ADD CONSTRAINT "LegalAcceptanceEvent_legalDocumentId_fkey" FOREIGN KEY ("legalDocumentId") REFERENCES "LegalDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilkRecord" ADD CONSTRAINT "MilkRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MilkRecord" ADD CONSTRAINT "MilkRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecord" ADD CONSTRAINT "FeedRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecord" ADD CONSTRAINT "FeedRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecord" ADD CONSTRAINT "FeedRecord_fatteningBatchId_fkey" FOREIGN KEY ("fatteningBatchId") REFERENCES "FatteningBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecord" ADD CONSTRAINT "FeedRecord_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecord" ADD CONSTRAINT "FeedRecord_inventoryTransactionId_fkey" FOREIGN KEY ("inventoryTransactionId") REFERENCES "InventoryTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_feedCatalogId_fkey" FOREIGN KEY ("feedCatalogId") REFERENCES "FeedCatalog"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryBalance" ADD CONSTRAINT "InventoryBalance_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryTransaction" ADD CONSTRAINT "InventoryTransaction_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryAuditLog" ADD CONSTRAINT "InventoryAuditLog_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InventoryAuditLog" ADD CONSTRAINT "InventoryAuditLog_inventoryItemId_fkey" FOREIGN KEY ("inventoryItemId") REFERENCES "InventoryItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceRecord" ADD CONSTRAINT "FinanceRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FinanceRecord" ADD CONSTRAINT "FinanceRecord_fatteningBatchId_fkey" FOREIGN KEY ("fatteningBatchId") REFERENCES "FatteningBatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthEvent" ADD CONSTRAINT "HealthEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthEvent" ADD CONSTRAINT "HealthEvent_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineRecord" ADD CONSTRAINT "VaccineRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineRecord" ADD CONSTRAINT "VaccineRecord_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmTreatment" ADD CONSTRAINT "FarmTreatment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmTreatment" ADD CONSTRAINT "FarmTreatment_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicket" ADD CONSTRAINT "SupportTicket_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketNote" ADD CONSTRAINT "SupportTicketNote_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketNote" ADD CONSTRAINT "SupportTicketNote_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketMessage" ADD CONSTRAINT "SupportTicketMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketAttachment" ADD CONSTRAINT "SupportTicketAttachment_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketAttachment" ADD CONSTRAINT "SupportTicketAttachment_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "SupportTicketMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedNutrition" ADD CONSTRAINT "FeedNutrition_feedItemId_fkey" FOREIGN KEY ("feedItemId") REFERENCES "FeedItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedInventory" ADD CONSTRAINT "FeedInventory_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedInventory" ADD CONSTRAINT "FeedInventory_feedItemId_fkey" FOREIGN KEY ("feedItemId") REFERENCES "FeedItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedPurchase" ADD CONSTRAINT "FeedPurchase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedPurchase" ADD CONSTRAINT "FeedPurchase_feedInventoryId_fkey" FOREIGN KEY ("feedInventoryId") REFERENCES "FeedInventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedPurchase" ADD CONSTRAINT "FeedPurchase_feedItemId_fkey" FOREIGN KEY ("feedItemId") REFERENCES "FeedItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedConsumption" ADD CONSTRAINT "FeedConsumption_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedConsumption" ADD CONSTRAINT "FeedConsumption_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedConsumption" ADD CONSTRAINT "FeedConsumption_feedInventoryId_fkey" FOREIGN KEY ("feedInventoryId") REFERENCES "FeedInventory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedConsumption" ADD CONSTRAINT "FeedConsumption_feedItemId_fkey" FOREIGN KEY ("feedItemId") REFERENCES "FeedItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedVendorProduct" ADD CONSTRAINT "FeedVendorProduct_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "FeedVendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedVendorProduct" ADD CONSTRAINT "FeedVendorProduct_feedItemId_fkey" FOREIGN KEY ("feedItemId") REFERENCES "FeedItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecommendationLog" ADD CONSTRAINT "FeedRecommendationLog_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRecommendationLog" ADD CONSTRAINT "FeedRecommendationLog_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivestockExpense" ADD CONSTRAINT "LivestockExpense_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivestockExpense" ADD CONSTRAINT "LivestockExpense_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedAnalyticsCache" ADD CONSTRAINT "FeedAnalyticsCache_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivestockAuditLog" ADD CONSTRAINT "LivestockAuditLog_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeEntry" ADD CONSTRAINT "AiKnowledgeEntry_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "AiKnowledgeSource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeEntry" ADD CONSTRAINT "AiKnowledgeEntry_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "AiKnowledgeImportRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeSource" ADD CONSTRAINT "AiKnowledgeSource_licenseId_fkey" FOREIGN KEY ("licenseId") REFERENCES "AiKnowledgeSourceLicense"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeSourceDocument" ADD CONSTRAINT "AiKnowledgeSourceDocument_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "AiKnowledgeSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeImportRun" ADD CONSTRAINT "AiKnowledgeImportRun_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "AiKnowledgeSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeImportRun" ADD CONSTRAINT "AiKnowledgeImportRun_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "AiKnowledgeSourceDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeImportJob" ADD CONSTRAINT "AiKnowledgeImportJob_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "AiKnowledgeImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeValidationItem" ADD CONSTRAINT "AiKnowledgeValidationItem_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "AiKnowledgeImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeQuarantineRecord" ADD CONSTRAINT "AiKnowledgeQuarantineRecord_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "AiKnowledgeImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeChunk" ADD CONSTRAINT "AiKnowledgeChunk_knowledgeEntryId_fkey" FOREIGN KEY ("knowledgeEntryId") REFERENCES "AiKnowledgeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeEmbeddingChunk" ADD CONSTRAINT "AiKnowledgeEmbeddingChunk_knowledgeEntryId_fkey" FOREIGN KEY ("knowledgeEntryId") REFERENCES "AiKnowledgeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeReview" ADD CONSTRAINT "AiKnowledgeReview_knowledgeEntryId_fkey" FOREIGN KEY ("knowledgeEntryId") REFERENCES "AiKnowledgeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiKnowledgeApproval" ADD CONSTRAINT "AiKnowledgeApproval_knowledgeEntryId_fkey" FOREIGN KEY ("knowledgeEntryId") REFERENCES "AiKnowledgeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeEntity" ADD CONSTRAINT "VkKnowledgeEntity_currentPublishedVersionId_fkey" FOREIGN KEY ("currentPublishedVersionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeEntity" ADD CONSTRAINT "VkKnowledgeEntity_currentDraftVersionId_fkey" FOREIGN KEY ("currentDraftVersionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeVersion" ADD CONSTRAINT "VkKnowledgeVersion_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "VkKnowledgeEntity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeVersion" ADD CONSTRAINT "VkKnowledgeVersion_supersedesVersionId_fkey" FOREIGN KEY ("supersedesVersionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeCitation" ADD CONSTRAINT "VkKnowledgeCitation_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeCitation" ADD CONSTRAINT "VkKnowledgeCitation_chunkId_fkey" FOREIGN KEY ("chunkId") REFERENCES "VkKnowledgeChunk"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeCitation" ADD CONSTRAINT "VkKnowledgeCitation_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "AiKnowledgeSource"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeCitation" ADD CONSTRAINT "VkKnowledgeCitation_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "AiKnowledgeSourceDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeChunk" ADD CONSTRAINT "VkKnowledgeChunk_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeEvidence" ADD CONSTRAINT "VkKnowledgeEvidence_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeConfidence" ADD CONSTRAINT "VkKnowledgeConfidence_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeReview" ADD CONSTRAINT "VkKnowledgeReview_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeApproval" ADD CONSTRAINT "VkKnowledgeApproval_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeAuditEvent" ADD CONSTRAINT "VkKnowledgeAuditEvent_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkKnowledgeChangeRequest" ADD CONSTRAINT "VkKnowledgeChangeRequest_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VkGovernanceConflict" ADD CONSTRAINT "VkGovernanceConflict_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_feed_ingredients" ADD CONSTRAINT "vk_feed_ingredients_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_feed_ingredients" ADD CONSTRAINT "vk_feed_ingredients_feedItemId_fkey" FOREIGN KEY ("feedItemId") REFERENCES "FeedItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_nutrient_requirements" ADD CONSTRAINT "vk_nutrient_requirements_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_toxic_feed_alerts" ADD CONSTRAINT "vk_toxic_feed_alerts_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_ration_templates" ADD CONSTRAINT "vk_ration_templates_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_seasonal_feed_calendars" ADD CONSTRAINT "vk_seasonal_feed_calendars_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feed_formulation_requests" ADD CONSTRAINT "feed_formulation_requests_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feed_formulation_requests" ADD CONSTRAINT "feed_formulation_requests_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_feed_advisor_sessions" ADD CONSTRAINT "ai_feed_advisor_sessions_formRequestId_fkey" FOREIGN KEY ("formRequestId") REFERENCES "feed_formulation_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_feed_advisor_sessions" ADD CONSTRAINT "ai_feed_advisor_sessions_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_generics" ADD CONSTRAINT "medicine_generics_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_generics" ADD CONSTRAINT "medicine_generics_knowledgeEntryId_fkey" FOREIGN KEY ("knowledgeEntryId") REFERENCES "AiKnowledgeEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_brands" ADD CONSTRAINT "medicine_brands_genericId_fkey" FOREIGN KEY ("genericId") REFERENCES "medicine_generics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_brands" ADD CONSTRAINT "medicine_brands_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_contracts" ADD CONSTRAINT "medicine_contracts_sponsorCompanyId_fkey" FOREIGN KEY ("sponsorCompanyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_contract_brands" ADD CONSTRAINT "medicine_contract_brands_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "medicine_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_contract_brands" ADD CONSTRAINT "medicine_contract_brands_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "medicine_brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "medicine_contract_audits" ADD CONSTRAINT "medicine_contract_audits_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "medicine_contracts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_knowledge_links" ADD CONSTRAINT "vk_knowledge_links_fromEntityId_fkey" FOREIGN KEY ("fromEntityId") REFERENCES "VkKnowledgeEntity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_knowledge_links" ADD CONSTRAINT "vk_knowledge_links_toEntityId_fkey" FOREIGN KEY ("toEntityId") REFERENCES "VkKnowledgeEntity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_knowledge_links" ADD CONSTRAINT "vk_knowledge_links_vkVersionId_fkey" FOREIGN KEY ("vkVersionId") REFERENCES "VkKnowledgeVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_knowledge_link_reviews" ADD CONSTRAINT "vk_knowledge_link_reviews_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "vk_knowledge_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_knowledge_link_approvals" ADD CONSTRAINT "vk_knowledge_link_approvals_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "vk_knowledge_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vk_knowledge_link_audit_events" ADD CONSTRAINT "vk_knowledge_link_audit_events_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "vk_knowledge_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSymptomDiseaseLink" ADD CONSTRAINT "AiSymptomDiseaseLink_symptomNodeId_fkey" FOREIGN KEY ("symptomNodeId") REFERENCES "AiSymptomNode"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSymptomDiseaseLink" ADD CONSTRAINT "AiSymptomDiseaseLink_knowledgeEntryId_fkey" FOREIGN KEY ("knowledgeEntryId") REFERENCES "AiKnowledgeEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartRecommendation" ADD CONSTRAINT "SmartRecommendation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormingRecord" ADD CONSTRAINT "DewormingRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmRiskSnapshot" ADD CONSTRAINT "FarmRiskSnapshot_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_disease_aliases" ADD CONSTRAINT "di_disease_aliases_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_disease_species_matrix" ADD CONSTRAINT "di_disease_species_matrix_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_disease_version_pointer" ADD CONSTRAINT "di_disease_version_pointer_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_graph_nodes" ADD CONSTRAINT "di_graph_nodes_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_graph_edges" ADD CONSTRAINT "di_graph_edges_fromNodeId_fkey" FOREIGN KEY ("fromNodeId") REFERENCES "di_graph_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_graph_edges" ADD CONSTRAINT "di_graph_edges_toNodeId_fkey" FOREIGN KEY ("toNodeId") REFERENCES "di_graph_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_graph_edge_evidence" ADD CONSTRAINT "di_graph_edge_evidence_edgeId_fkey" FOREIGN KEY ("edgeId") REFERENCES "di_graph_edges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_symptom_colloquial" ADD CONSTRAINT "di_symptom_colloquial_symptomCode_fkey" FOREIGN KEY ("symptomCode") REFERENCES "di_symptom_taxonomy"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_differential_candidates" ADD CONSTRAINT "di_differential_candidates_runId_fkey" FOREIGN KEY ("runId") REFERENCES "di_differential_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_differential_candidates" ADD CONSTRAINT "di_differential_candidates_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_prevalence_table" ADD CONSTRAINT "di_prevalence_table_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_outbreak_signals" ADD CONSTRAINT "di_outbreak_signals_registryId_fkey" FOREIGN KEY ("registryId") REFERENCES "di_disease_registry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_safety_evaluation_logs" ADD CONSTRAINT "di_safety_evaluation_logs_policyVersion_fkey" FOREIGN KEY ("policyVersion") REFERENCES "di_safety_policies"("version") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_case_turns" ADD CONSTRAINT "di_case_turns_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "di_case_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_case_escalations" ADD CONSTRAINT "di_case_escalations_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "di_case_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_vet_case_reviews" ADD CONSTRAINT "di_vet_case_reviews_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "di_case_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_vet_differential_overrides" ADD CONSTRAINT "di_vet_differential_overrides_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "di_vet_case_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "di_vet_sign_offs" ADD CONSTRAINT "di_vet_sign_offs_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "di_vet_case_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiSmartAlert" ADD CONSTRAINT "AiSmartAlert_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ai_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_extensionId_fkey" FOREIGN KEY ("extensionId") REFERENCES "ai_marketplace_extensions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_model_rate_history" ADD CONSTRAINT "ai_model_rate_history_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "ai_models"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_api_keys" ADD CONSTRAINT "ai_api_keys_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ai_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_routes" ADD CONSTRAINT "ai_routes_primaryProviderId_fkey" FOREIGN KEY ("primaryProviderId") REFERENCES "ai_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_routes" ADD CONSTRAINT "ai_routes_primaryModelId_fkey" FOREIGN KEY ("primaryModelId") REFERENCES "ai_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "ai_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "ai_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "ai_routes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_promptId_fkey" FOREIGN KEY ("promptId") REFERENCES "ai_prompts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_failoverRuleId_fkey" FOREIGN KEY ("failoverRuleId") REFERENCES "ai_failover_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_failover_rules" ADD CONSTRAINT "ai_failover_rules_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "ai_routes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_failover_rules" ADD CONSTRAINT "ai_failover_rules_fromProviderId_fkey" FOREIGN KEY ("fromProviderId") REFERENCES "ai_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_failover_rules" ADD CONSTRAINT "ai_failover_rules_toProviderId_fkey" FOREIGN KEY ("toProviderId") REFERENCES "ai_providers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_failover_rules" ADD CONSTRAINT "ai_failover_rules_fromModelId_fkey" FOREIGN KEY ("fromModelId") REFERENCES "ai_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_failover_rules" ADD CONSTRAINT "ai_failover_rules_toModelId_fkey" FOREIGN KEY ("toModelId") REFERENCES "ai_models"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_api_key_audit_logs" ADD CONSTRAINT "ai_api_key_audit_logs_apiKeyId_fkey" FOREIGN KEY ("apiKeyId") REFERENCES "ai_api_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthWorkerProfile" ADD CONSTRAINT "HealthWorkerProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthWorkerProfileArea" ADD CONSTRAINT "HealthWorkerProfileArea_healthWorkerId_fkey" FOREIGN KEY ("healthWorkerId") REFERENCES "HealthWorkerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HealthWorkerProfileArea" ADD CONSTRAINT "HealthWorkerProfileArea_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Farm" ADD CONSTRAINT "Farm_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "FarmSite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Farm" ADD CONSTRAINT "Farm_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmSite" ADD CONSTRAINT "FarmSite_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmProfile" ADD CONSTRAINT "FarmProfile_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmShed" ADD CONSTRAINT "FarmShed_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmMember" ADD CONSTRAINT "FarmMember_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmTask" ADD CONSTRAINT "FarmTask_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationGroupDisease" ADD CONSTRAINT "VaccinationGroupDisease_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "VaccinationGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationGroupDisease" ADD CONSTRAINT "VaccinationGroupDisease_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Flock" ADD CONSTRAINT "Flock_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Flock" ADD CONSTRAINT "Flock_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Flock" ADD CONSTRAINT "Flock_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "VaccinationGroup"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineRule" ADD CONSTRAINT "VaccineRule_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineRuleVersion" ADD CONSTRAINT "VaccineRuleVersion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "VaccineRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineRuleCatchUp" ADD CONSTRAINT "VaccineRuleCatchUp_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "VaccineRuleVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineProduct" ADD CONSTRAINT "VaccineProduct_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineSponsorship" ADD CONSTRAINT "VaccineSponsorship_productId_fkey" FOREIGN KEY ("productId") REFERENCES "VaccineProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineSponsorship" ADD CONSTRAINT "VaccineSponsorship_sponsorCompanyId_fkey" FOREIGN KEY ("sponsorCompanyId") REFERENCES "vet_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationSubjectSetup" ADD CONSTRAINT "VaccinationSubjectSetup_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "VaccinationGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationEvent" ADD CONSTRAINT "VaccinationEvent_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationEvent" ADD CONSTRAINT "VaccinationEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "VaccineProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationEvent" ADD CONSTRAINT "VaccinationEvent_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "VaccineRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "VaccinationPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_diseaseId_fkey" FOREIGN KEY ("diseaseId") REFERENCES "VaccineDisease"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "VaccineRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccinationPlanItem" ADD CONSTRAINT "VaccinationPlanItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "VaccineProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineReminder" ADD CONSTRAINT "VaccineReminder_planItemId_fkey" FOREIGN KEY ("planItemId") REFERENCES "VaccinationPlanItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineCoAdminRule" ADD CONSTRAINT "VaccineCoAdminRule_diseaseAId_fkey" FOREIGN KEY ("diseaseAId") REFERENCES "VaccineDisease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VaccineCoAdminRule" ADD CONSTRAINT "VaccineCoAdminRule_diseaseBId_fkey" FOREIGN KEY ("diseaseBId") REFERENCES "VaccineDisease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceImage" ADD CONSTRAINT "ProviderServiceImage_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceImage" ADD CONSTRAINT "ProviderServiceImage_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceReview" ADD CONSTRAINT "ProviderServiceReview_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceReview" ADD CONSTRAINT "ProviderServiceReview_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceReview" ADD CONSTRAINT "ProviderServiceReview_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerDocument" ADD CONSTRAINT "PartnerDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerDocument" ADD CONSTRAINT "PartnerDocument_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoctorTrack" ADD CONSTRAINT "DoctorTrack_doctorProfileId_fkey" FOREIGN KEY ("doctorProfileId") REFERENCES "DoctorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogCategory" ADD CONSTRAINT "CatalogCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CatalogCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCatalogCategory" ADD CONSTRAINT "ServiceCatalogCategory_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "ServiceCatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCatalogCategory" ADD CONSTRAINT "ServiceCatalogCategory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_catalogId_fkey" FOREIGN KEY ("catalogId") REFERENCES "ServiceCatalogItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceCatalogMedia" ADD CONSTRAINT "ServiceCatalogMedia_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceVideo" ADD CONSTRAINT "ProviderServiceVideo_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "ProviderServiceOffering"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderServiceVideo" ADD CONSTRAINT "ProviderServiceVideo_mediaAssetId_fkey" FOREIGN KEY ("mediaAssetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_uploadedFileId_fkey" FOREIGN KEY ("uploadedFileId") REFERENCES "UploadedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaVariant" ADD CONSTRAINT "MediaVariant_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaUpload" ADD CONSTRAINT "MediaUpload_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaProcessingJob" ADD CONSTRAINT "MediaProcessingJob_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAccessPermission" ADD CONSTRAINT "MediaAccessPermission_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaAuditLog" ADD CONSTRAINT "MediaAuditLog_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PartnerPublicProfile" ADD CONSTRAINT "PartnerPublicProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "WalletAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServicePayment" ADD CONSTRAINT "ServicePayment_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceVisitProof" ADD CONSTRAINT "ServiceVisitProof_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ServiceDispute" ADD CONSTRAINT "ServiceDispute_serviceRequestId_fkey" FOREIGN KEY ("serviceRequestId") REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeedRationPlan" ADD CONSTRAINT "FeedRationPlan_requirementSetId_fkey" FOREIGN KEY ("requirementSetId") REFERENCES "FeedRequirementSet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeSlotBooking" ADD CONSTRAINT "FreeSlotBooking_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "PartnerFreeSlot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeQuestionCommentReport" ADD CONSTRAINT "FreeQuestionCommentReport_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "FreeQuestionComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeZoneRewardPrize" ADD CONSTRAINT "FreeZoneRewardPrize_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "FreeZoneRewardPeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeZoneRewardWinner" ADD CONSTRAINT "FreeZoneRewardWinner_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "FreeZoneRewardPeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FreeZoneRewardAppeal" ADD CONSTRAINT "FreeZoneRewardAppeal_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "FreeZoneRewardPeriod"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormRule" ADD CONSTRAINT "DewormRule_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormRuleVersion" ADD CONSTRAINT "DewormRuleVersion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "DewormRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormEvent" ADD CONSTRAINT "DewormEvent_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormEvent" ADD CONSTRAINT "DewormEvent_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormEvent" ADD CONSTRAINT "DewormEvent_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "DewormRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "DewormPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "DewormTarget"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormPlanItem" ADD CONSTRAINT "DewormPlanItem_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "DewormRuleVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormReminder" ADD CONSTRAINT "DewormReminder_planItemId_fkey" FOREIGN KEY ("planItemId") REFERENCES "DewormPlanItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormProduct" ADD CONSTRAINT "DewormProduct_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "medicine_brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_vaccineProductId_fkey" FOREIGN KEY ("vaccineProductId") REFERENCES "VaccineProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_dewormProductId_fkey" FOREIGN KEY ("dewormProductId") REFERENCES "DewormProduct"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "vet_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MedicineQualityReport" ADD CONSTRAINT "MedicineQualityReport_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalBreed" ADD CONSTRAINT "AnimalBreed_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "AnimalSpecies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "CustomerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_shedId_fkey" FOREIGN KEY ("shedId") REFERENCES "FarmShed"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "AnimalSpecies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Animal" ADD CONSTRAINT "Animal_breedId_fkey" FOREIGN KEY ("breedId") REFERENCES "AnimalBreed"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalPhoto" ADD CONSTRAINT "AnimalPhoto_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalMeasurement" ADD CONSTRAINT "AnimalMeasurement_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalDailyCheckin" ADD CONSTRAINT "AnimalDailyCheckin_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalAnalysis" ADD CONSTRAINT "AnimalAnalysis_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormProductPack" ADD CONSTRAINT "DewormProductPack_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormProductPrice" ADD CONSTRAINT "DewormProductPrice_packId_fkey" FOREIGN KEY ("packId") REFERENCES "DewormProductPack"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormSponsorEntry" ADD CONSTRAINT "DewormSponsorEntry_listId_fkey" FOREIGN KEY ("listId") REFERENCES "DewormSponsorList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DewormSponsorEntry" ADD CONSTRAINT "DewormSponsorEntry_productId_fkey" FOREIGN KEY ("productId") REFERENCES "DewormProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmFeedLedger" ADD CONSTRAINT "FarmFeedLedger_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "FarmFeedStock"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AnimalStageEvent" ADD CONSTRAINT "AnimalStageEvent_animalId_fkey" FOREIGN KEY ("animalId") REFERENCES "Animal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmDailyLog" ADD CONSTRAINT "FarmDailyLog_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmChangeRequest" ADD CONSTRAINT "FarmChangeRequest_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmLedgerEntry" ADD CONSTRAINT "FarmLedgerEntry_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmAttendance" ADD CONSTRAINT "FarmAttendance_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "FarmMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmPayrollPayment" ADD CONSTRAINT "FarmPayrollPayment_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "FarmMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FarmDayClose" ADD CONSTRAINT "FarmDayClose_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "Farm"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConsultation" ADD CONSTRAINT "TelemedConsultation_patientUserId_fkey" FOREIGN KEY ("patientUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConsultation" ADD CONSTRAINT "TelemedConsultation_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConsultation" ADD CONSTRAINT "TelemedConsultation_intakeAnimalId_fkey" FOREIGN KEY ("intakeAnimalId") REFERENCES "Animal"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConsultationEvent" ADD CONSTRAINT "TelemedConsultationEvent_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "TelemedConsultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedPayment" ADD CONSTRAINT "TelemedPayment_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "TelemedConsultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedPaymentTransaction" ADD CONSTRAINT "TelemedPaymentTransaction_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "TelemedPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedLedgerEntry" ADD CONSTRAINT "TelemedLedgerEntry_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "TelemedPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorEarning" ADD CONSTRAINT "TelemedDoctorEarning_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "TelemedConsultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorEarning" ADD CONSTRAINT "TelemedDoctorEarning_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "TelemedDoctorPayout"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorEarning" ADD CONSTRAINT "TelemedDoctorEarning_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedDoctorPayout" ADD CONSTRAINT "TelemedDoctorPayout_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedVideoCallEvent" ADD CONSTRAINT "TelemedVideoCallEvent_callId_fkey" FOREIGN KEY ("callId") REFERENCES "TelemedVideoCall"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedPayoutAccount" ADD CONSTRAINT "TelemedPayoutAccount_doctorUserId_fkey" FOREIGN KEY ("doctorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedConversationRead" ADD CONSTRAINT "TelemedConversationRead_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TelemedConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedMessage" ADD CONSTRAINT "TelemedMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TelemedConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedMessage" ADD CONSTRAINT "TelemedMessage_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "TelemedAttachment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedMessageReaction" ADD CONSTRAINT "TelemedMessageReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "TelemedMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedAttachment" ADD CONSTRAINT "TelemedAttachment_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "TelemedConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelemedQuestionItem" ADD CONSTRAINT "TelemedQuestionItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "TelemedQuestionCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogStagingCategory" ADD CONSTRAINT "CatalogStagingCategory_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CatalogImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogStagingProduct" ADD CONSTRAINT "CatalogStagingProduct_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CatalogImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogStagingMedicine" ADD CONSTRAINT "CatalogStagingMedicine_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CatalogImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogMedicine" ADD CONSTRAINT "CatalogMedicine_genericId_fkey" FOREIGN KEY ("genericId") REFERENCES "CatalogMedicineGeneric"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogMedicine" ADD CONSTRAINT "CatalogMedicine_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "CatalogMedicineCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogMedicineVariant" ADD CONSTRAINT "CatalogMedicineVariant_medicineId_fkey" FOREIGN KEY ("medicineId") REFERENCES "CatalogMedicine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductCategory" ADD CONSTRAINT "CatalogProductCategory_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "CatalogProductCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductCategoryLink" ADD CONSTRAINT "CatalogProductCategoryLink_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductCategoryLink" ADD CONSTRAINT "CatalogProductCategoryLink_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogProductCategory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProduct" ADD CONSTRAINT "CatalogProduct_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "CatalogProductCategory"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProduct" ADD CONSTRAINT "CatalogProduct_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "CatalogBrand"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductVariant" ADD CONSTRAINT "CatalogProductVariant_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductSource" ADD CONSTRAINT "CatalogProductSource_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductSource" ADD CONSTRAINT "CatalogProductSource_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "CatalogProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductPrice" ADD CONSTRAINT "CatalogProductPrice_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "CatalogProductSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductImage" ADD CONSTRAINT "CatalogProductImage_productId_fkey" FOREIGN KEY ("productId") REFERENCES "CatalogProduct"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CatalogProductImage" ADD CONSTRAINT "CatalogProductImage_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "CatalogProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_vetCompanyId_fkey" FOREIGN KEY ("vetCompanyId") REFERENCES "vet_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_catalogCompanyId_fkey" FOREIGN KEY ("catalogCompanyId") REFERENCES "CatalogMedicineCompany"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMember" ADD CONSTRAINT "OrganizationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationInvite" ADD CONSTRAINT "OrganizationInvite_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataAccessGrant" ADD CONSTRAINT "DataAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenBull" ADD CONSTRAINT "SemenBull_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenBatch" ADD CONSTRAINT "SemenBatch_semenProviderId_fkey" FOREIGN KEY ("semenProviderId") REFERENCES "SemenProvider"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenBatch" ADD CONSTRAINT "SemenBatch_bullId_fkey" FOREIGN KEY ("bullId") REFERENCES "SemenBull"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenStockMovement" ADD CONSTRAINT "SemenStockMovement_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "TechnicianSemenInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenStockMovement" ADD CONSTRAINT "SemenStockMovement_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "SemenBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenStockAlert" ADD CONSTRAINT "SemenStockAlert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SemenChangeRequest" ADD CONSTRAINT "SemenChangeRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiPregnancyCheck" ADD CONSTRAINT "AiPregnancyCheck_aiServiceRecordId_fkey" FOREIGN KEY ("aiServiceRecordId") REFERENCES "AiServiceRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

