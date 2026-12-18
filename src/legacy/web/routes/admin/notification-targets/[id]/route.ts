import { requireAdminApiActor } from "@/lib/admin-auth/api-guard";
import { jsonError, jsonOk } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { readPetReviews } from "../../../../../../modules/partner-auth/pet-review.rules.js";

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireAdminApiActor(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  try {
    const notice = await prisma.notification.findFirst({
      where: { id, userId: auth.actor.id }, select: { metadataJson: true },
    });
    if (!notice) return jsonError("NOT_FOUND", "Notification not found", 404);
    const raw = notice.metadataJson;
    const m = raw && typeof raw === "object" && !Array.isArray(raw)
      ? raw as Record<string, unknown> : {};
    if (m.providerServiceReview === true && typeof m.offeringId === "string" && m.subject !== "media") {
      const offering = await prisma.providerServiceOffering.findUnique({
        where: { id: m.offeringId }, select: { id: true },
      });
      return jsonOk({ href: offering ? `/admin/services/${encodeURIComponent(offering.id)}` : null });
    }
    if (m.doctorReview !== true) return jsonOk({ href: null });
    if (m.subject === "profile") return jsonOk({ href: "/admin/partner-media" });
    const target = typeof m.id === "string" ? m.id : "";
    const sections: Record<string, string> = {
      application: "application", document: "documents", qualification: "practice",
      location: "locations", service: "services", profile: "biography",
    };
    const section = typeof m.subject === "string" ? sections[m.subject] : undefined;
    if (!target || !section) return jsonOk({ href: null });
    let doctorId = typeof m.doctorProfileId === "string" ? m.doctorProfileId : null;
    let species = typeof m.species === "string" ? m.species : null;
    let emergency = m.reviewArea === "emergency";
    if (!doctorId) {
      if (m.subject === "application") {
        doctorId = (await prisma.doctorProfile.findUnique({ where: { id: target }, select: { id: true } }))?.id ?? null;
      } else if (m.subject === "qualification") {
        const track = await prisma.doctorTrack.findUnique({
          where: { id: target }, select: { doctorProfileId: true, kind: true, petReviews: true },
        });
        doctorId = track?.doctorProfileId ??
          (await prisma.doctorProfile.findUnique({ where: { id: target }, select: { id: true } }))?.id ?? null;
        if (!track && doctorId) emergency = true;
        if (track?.kind === "PET" && !species) {
          const pending = Object.entries(readPetReviews(track.petReviews))
            .filter(([, review]) => review.status === "PENDING_VERIFICATION");
          if (pending.length === 1) species = pending[0][0];
        }
      } else if (m.subject === "document") {
        const doc = await prisma.partnerDocument.findUnique({ where: { id: target }, select: { userId: true, role: true } });
        if (doc?.role === "DOCTOR") doctorId =
          (await prisma.doctorProfile.findUnique({ where: { userId: doc.userId }, select: { id: true } }))?.id ?? null;
      } else if (m.subject === "location") {
        doctorId = (await prisma.doctorServiceBase.findUnique({ where: { id: target }, select: { doctorProfileId: true } }))?.doctorProfileId ?? null;
      } else if (m.subject === "profile") {
        doctorId = (await prisma.doctorProfile.findUnique({ where: { userId: target }, select: { id: true } }))?.id ?? null;
      } else if (m.subject === "service") {
        const offering = await prisma.providerServiceOffering.findUnique({
          where: { id: target }, select: { kind: true, providerId: true },
        });
        if (offering?.kind === "DOCTOR") return jsonOk({ href: `/admin/services/${encodeURIComponent(target)}` });
      }
    }
    if (!doctorId) return jsonOk({ href: null });
    const hash = section === "practice" && emergency ? "#emergency-review"
      : section === "practice" && species && /^(cat|dog|rabbit|bird|reptile|other_pet)$/.test(species)
      ? `#pet-species-${species}` : "";
    return jsonOk({ href: `/admin/doctors/${encodeURIComponent(doctorId)}?section=${section}${hash}` });
  } catch {
    return jsonError("DATABASE_ERROR", "Could not resolve review destination", 500);
  }
}
