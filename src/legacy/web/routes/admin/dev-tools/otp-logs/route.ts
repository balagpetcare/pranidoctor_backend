import { jsonError, jsonOk } from "@/lib/api-response";
import { requireAdminPanelApiAccess } from "@/lib/admin-auth/api-guard";
import { getOtpDevLogSnapshotForAdmin } from "@/lib/mobile-auth/otp-dev-log";
import {
  getOtpConfig,
  isOtpDebugPanelAllowed,
} from "@/lib/mobile-auth/otp-env";
import { getMailProviderStatus } from "../../../../../../modules/partner-auth/partner-mailer.js";
import {
  getPortalOtpDevLogSnapshotForAdmin,
  shouldExposePortalOtpPlaintext,
} from "../../../../../../modules/portal/portal-otp-dev-log.js";

export async function GET(request: Request) {
  if (!isOtpDebugPanelAllowed()) {
    return jsonError(
      "FORBIDDEN",
      "এই ডিবাগ টুল শুধু ডেভ/স্টেজিং বা OTP_DEBUG_PANEL_ENABLED চালু থাকলে ব্যবহার করা যায়।",
      403,
    );
  }

  // The guard must see the Fetch request: on compat routes Express ALS alone can miss the
  // cookie header, which used to answer 401 for a signed-in super admin.
  const denied = await requireAdminPanelApiAccess(request);
  if (denied) return denied;

  const cfg = getOtpConfig();
  const mail = getMailProviderStatus();
  return jsonOk({
    otpMode: cfg.mode,
    entries: getOtpDevLogSnapshotForAdmin(),
    portal: {
      entries: getPortalOtpDevLogSnapshotForAdmin(),
      /** False in a production build: the rows arrive masked, with `otpPlain: null`. */
      exposePlain: shouldExposePortalOtpPlaintext(),
    },
    mail: { provider: mail.provider, devOutboxEnabled: mail.enabled },
  });
}
