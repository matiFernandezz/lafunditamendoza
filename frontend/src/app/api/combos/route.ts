import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/auth";
import { colorRpc } from "@/lib/server/colorManagement";
import { jsonError, readJsonBody } from "@/lib/server/http";
import { isOptionalText, isPositiveNumber, isUuid } from "@/lib/server/validate";
import { MAX_DESCRIPTION_LENGTH, MAX_NAME_LENGTH } from "../products/limits";

// Crea o actualiza un combo funda + vidrio (función SQL save_case_glass_combo):
// { product_id?, name, description?, case_product_id, glass_product_id,
//   price_base (hasta el 16), price_new (desde el 17) }.
export async function POST(request: NextRequest) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { product_id, name, description, case_product_id, glass_product_id, price_base, price_new } =
    await readJsonBody(request);

  if (product_id !== undefined && !isUuid(product_id)) return jsonError(400, "product_id debe ser un uuid valido");
  if (typeof name !== "string" || name.trim() === "" || name.trim().length > MAX_NAME_LENGTH) {
    return jsonError(400, `El nombre es obligatorio (hasta ${MAX_NAME_LENGTH} caracteres)`);
  }
  if (!isOptionalText(description, MAX_DESCRIPTION_LENGTH)) {
    return jsonError(400, `La descripción puede tener hasta ${MAX_DESCRIPTION_LENGTH} caracteres`);
  }
  if (!isUuid(case_product_id) || !isUuid(glass_product_id)) return jsonError(400, "Elegí la funda y el vidrio");
  if (!isPositiveNumber(price_base) || !isPositiveNumber(price_new)) {
    return jsonError(400, "Los dos precios tienen que ser mayores a 0");
  }

  return colorRpc("save_case_glass_combo", {
    p_product_id: product_id ?? null,
    p_name: name,
    p_description: description ?? null,
    p_case_id: case_product_id,
    p_glass_id: glass_product_id,
    p_price_base: price_base,
    p_price_new: price_new,
  });
}
