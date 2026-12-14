import type { MobileUserSettings } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

import { authRequestContext } from "../../../../modules/auth/auth-audit.service.js";
import { recordLegalConsentFireAndForget } from "./legal-consent-audit.js";
import { loadLegalConfig, type LegalConfig } from "./legal-config.js";
import {
  AI_CONSENT_CONTENT_BN,
  LEGAL_TITLES_BN,
  PRIVACY_CONTENT_BN,
  TERMS_CONTENT_BN,
} from "./legal-content-bn.js";
import { resolveLegalConsentStatus } from "./mobile-legal-consent.js";
import { getOrCreateMobileUserSettings } from "./mobile-settings-store.js";
import type { SyncSettingsBody } from "./schemas.js";

export type { LegalConfig };

function mapSettingsDto(row: MobileUserSettings, legal: LegalConfig) {
  const status = resolveLegalConsentStatus(row, legal);

  return {
    settings: {
      theme: row.theme,
      locale: row.locale,
      privacyAcceptedVersion: row.privacyAcceptedVersion,
      privacyAcceptedAt: row.privacyAcceptedAt?.toISOString() ?? null,
      termsAcceptedVersion: row.termsAcceptedVersion,
      termsAcceptedAt: row.termsAcceptedAt?.toISOString() ?? null,
      aiAcceptedVersion: row.aiAcceptedVersion,
      aiAcceptedAt: row.aiAcceptedAt?.toISOString() ?? null,
      vetAcceptedVersion: row.vetAcceptedVersion,
      vetAcceptedAt: row.vetAcceptedAt?.toISOString() ?? null,
      emergencyAcceptedVersion: row.emergencyAcceptedVersion,
      emergencyAcceptedAt: row.emergencyAcceptedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    },
    legal: {
      privacyPolicyUrl: legal.privacyPolicyUrl,
      termsOfServiceUrl: legal.termsOfServiceUrl,
      privacyVersion: legal.privacyVersion,
      termsVersion: legal.termsVersion,
      aiConsentVersion: legal.aiConsentVersion,
      vetDisclaimerVersion: legal.vetDisclaimerVersion,
      emergencyLimitationVersion: legal.emergencyLimitationVersion,
      privacyAccepted: status.privacyAccepted,
      termsAccepted: status.termsAccepted,
      aiConsentAccepted: status.aiConsentAccepted,
      vetDisclaimerAccepted: status.vetDisclaimerAccepted,
      emergencyLimitationAccepted: status.emergencyLimitationAccepted,
      enforcePrivacyConsent: status.enforcePrivacyConsent,
      legalGateEnabled: status.legalGateEnabled,
      allRequiredAccepted: status.allRequiredAccepted,
      missing: status.missing,
      privacyRequired: !status.privacyAccepted,
      termsRequired: !status.termsAccepted,
      aiConsentRequired: !status.aiConsentAccepted,
      vetDisclaimerRequired: !status.vetDisclaimerAccepted,
      emergencyLimitationRequired: !status.emergencyLimitationAccepted,
    },
  };
}

export async function getMobileSettingsForUser(userId: string) {
  const [row, legal] = await Promise.all([getOrCreateMobileUserSettings(userId), loadLegalConfig()]);
  return mapSettingsDto(row, legal);
}

function isBnLocale(locale: string | null | undefined): boolean {
  return !locale || locale.toLowerCase().startsWith("bn");
}

function mapLegalDocument(
  type: "privacy" | "terms" | "ai",
  row: MobileUserSettings,
  legal: LegalConfig,
) {
  if (type === "privacy") {
    return {
      type: "privacy" as const,
      version: legal.privacyVersion,
      url: legal.privacyPolicyUrl,
      title: isBnLocale(row.locale) ? LEGAL_TITLES_BN.privacy : legal.privacyTitle,
      content: isBnLocale(row.locale) ? PRIVACY_CONTENT_BN : legal.privacyContent,
      accepted: row.privacyAcceptedVersion === legal.privacyVersion,
      acceptedAt: row.privacyAcceptedAt?.toISOString() ?? null,
    };
  }
  if (type === "terms") {
    return {
      type: "terms" as const,
      version: legal.termsVersion,
      url: legal.termsOfServiceUrl,
      title: isBnLocale(row.locale) ? LEGAL_TITLES_BN.terms : legal.termsTitle,
      content: isBnLocale(row.locale) ? TERMS_CONTENT_BN : legal.termsContent,
      accepted: row.termsAcceptedVersion === legal.termsVersion,
      acceptedAt: row.termsAcceptedAt?.toISOString() ?? null,
    };
  }
  return {
    type: "ai" as const,
    version: legal.aiConsentVersion,
    url: legal.privacyPolicyUrl,
    title: isBnLocale(row.locale) ? LEGAL_TITLES_BN.ai : legal.aiConsentTitle,
    content: isBnLocale(row.locale) ? AI_CONSENT_CONTENT_BN : legal.aiConsentContent,
    accepted: row.aiAcceptedVersion === legal.aiConsentVersion,
    acceptedAt: row.aiAcceptedAt?.toISOString() ?? null,
  };
}

export async function getPrivacyDocumentForUser(userId: string) {
  const [row, legal] = await Promise.all([getOrCreateMobileUserSettings(userId), loadLegalConfig()]);
  return { document: mapLegalDocument("privacy", row, legal) };
}

export async function getTermsDocumentForUser(userId: string) {
  const [row, legal] = await Promise.all([getOrCreateMobileUserSettings(userId), loadLegalConfig()]);
  return { document: mapLegalDocument("terms", row, legal) };
}

export async function getAiConsentDocumentForUser(userId: string) {
  const [row, legal] = await Promise.all([getOrCreateMobileUserSettings(userId), loadLegalConfig()]);
  return { document: mapLegalDocument("ai", row, legal) };
}

export async function syncMobileSettingsForUser(
  userId: string,
  body: SyncSettingsBody,
  request?: Request,
) {
  const legal = await loadLegalConfig();
  const now = new Date();
  const ctx = request ? authRequestContext(request) : {};

  const data: Parameters<typeof prisma.mobileUserSettings.upsert>[0]["update"] = {
    updatedAt: now,
    ...(body.theme !== undefined ? { theme: body.theme } : {}),
    ...(body.locale !== undefined ? { locale: body.locale } : {}),
  };

  if (body.acceptPrivacyVersion === legal.privacyVersion) {
    data.privacyAcceptedVersion = legal.privacyVersion;
    data.privacyAcceptedAt = now;
    recordLegalConsentFireAndForget({
      userId,
      consentType: "PRIVACY",
      version: legal.privacyVersion,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
    });
  }
  if (body.acceptTermsVersion === legal.termsVersion) {
    data.termsAcceptedVersion = legal.termsVersion;
    data.termsAcceptedAt = now;
    recordLegalConsentFireAndForget({
      userId,
      consentType: "TERMS",
      version: legal.termsVersion,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
    });
  }
  if (body.acceptAiVersion === legal.aiConsentVersion) {
    data.aiAcceptedVersion = legal.aiConsentVersion;
    data.aiAcceptedAt = now;
    recordLegalConsentFireAndForget({
      userId,
      consentType: "AI_PROCESSING",
      version: legal.aiConsentVersion,
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      metadata: {
        surface: body.acceptAiSurface ?? "SETTINGS",
        kind: "AI_DISCLAIMER_ACCEPT",
      },
    });
  }
  if (body.acceptVetVersion === legal.vetDisclaimerVersion) {
    data.vetAcceptedVersion = legal.vetDisclaimerVersion;
    data.vetAcceptedAt = now;
    recordLegalConsentFireAndForget({
      userId,
      consentType: "VET_ADVICE",
      version: legal.vetDisclaimerVersion,
      channel: "MOBILE",
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      metadata: {
        surface: body.acceptVetSurface ?? "SETTINGS",
        kind: "VET_DISCLAIMER_ACCEPT",
        ...(body.acceptVetServiceRequestId
          ? { serviceRequestId: body.acceptVetServiceRequestId }
          : {}),
      },
    });
  }
  if (body.acceptEmergencyVersion === legal.emergencyLimitationVersion) {
    data.emergencyAcceptedVersion = legal.emergencyLimitationVersion;
    data.emergencyAcceptedAt = now;
    recordLegalConsentFireAndForget({
      userId,
      consentType: "EMERGENCY_SERVICE",
      version: legal.emergencyLimitationVersion,
      channel: "MOBILE",
      ipAddress: ctx.ipAddress ?? null,
      userAgent: ctx.userAgent ?? null,
      metadata: {
        surface: body.acceptEmergencySurface ?? "SETTINGS",
        kind: "EMERGENCY_LIMITATION_ACCEPT",
        ...(body.acceptEmergencyServiceRequestId
          ? { serviceRequestId: body.acceptEmergencyServiceRequestId }
          : {}),
      },
    });
  }

  const row = await prisma.mobileUserSettings.upsert({
    where: { userId },
    create: {
      ...data,
      userId,
    } as Parameters<typeof prisma.mobileUserSettings.upsert>[0]["create"],
    update: data,
  });

  return mapSettingsDto(row, legal);
}

// Re-export for admin and tests
export { loadLegalConfig } from "./legal-config.js";
