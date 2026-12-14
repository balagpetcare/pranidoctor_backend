import { jsonError } from "@/lib/api-response";

/** Maps catalog validation errors thrown by the farm service to 422 responses. */
export function typeErrorResponse(message: string): Response | null {
  if (message.startsWith("FARM_TYPE_ALREADY_EXISTS:")) {
    return jsonError(
      "FARM_TYPE_ALREADY_EXISTS",
      "এই ধরনের খামার আপনার আগে থেকেই আছে। একই ধরনের দ্বিতীয় খামার খোলা যায় না।",
      409,
      { existingFarmId: message.split(":")[1] },
    );
  }
  switch (message) {
    case "INVALID_FARM_TYPE":
      return jsonError("INVALID_FARM_TYPE", "Farm type is not available", 422);
    case "SUB_TYPE_REQUIRED":
      return jsonError("SUB_TYPE_REQUIRED", "Choose a sub type for this farm type", 422);
    case "INVALID_SUB_TYPE":
      return jsonError("INVALID_SUB_TYPE", "Sub type does not match the farm type", 422);
    case "FARM_TYPE_HAS_INCOMPATIBLE_ANIMALS":
      return jsonError(
        "FARM_TYPE_HAS_INCOMPATIBLE_ANIMALS",
        "Some animals in this farm do not match the new farm type. Remove them first.",
        422,
      );
    default:
      return null;
  }
}
