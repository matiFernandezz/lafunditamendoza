import type { NextRequest } from "next/server";
import { getCurrentPrices, isUuid } from "@/lib/catalog";
import { jsonData, jsonError, readJsonBody } from "@/lib/server/http";

const MAX_IDS = 40;

// Pública: el carrito pregunta el precio de hoy de lo que tiene guardado, para
// no mostrar uno viejo cuando empieza o termina un descuento.
export async function POST(request: NextRequest) {
  const { variant_ids } = await readJsonBody(request);
  if (!Array.isArray(variant_ids) || variant_ids.length === 0 || variant_ids.length > MAX_IDS || !variant_ids.every(isUuid)) {
    return jsonError(400, `variant_ids tiene que ser una lista de hasta ${MAX_IDS} variantes`);
  }
  try {
    return jsonData(await getCurrentPrices(variant_ids));
  } catch {
    return jsonError(500, "No pudimos actualizar los precios.");
  }
}
