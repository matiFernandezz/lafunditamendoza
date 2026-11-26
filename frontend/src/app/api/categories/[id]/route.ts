import type { NextRequest } from "next/server";
import { DISCOUNT_COLUMNS, MAX_CATEGORY_DISCOUNT, MAX_DISCOUNT_LABEL } from "@/lib/discounts";
import { requireAdmin } from "@/lib/server/auth";
import { jsonData, jsonError, readJsonBody } from "@/lib/server/http";
import { isStoreImageUrl, removeStoreImage } from "@/lib/server/storeContent";
import { isUuid } from "@/lib/server/validate";
import { supabaseAdmin } from "@/lib/supabase/admin";

const KINDS = ["color", "motif", "none"];

/**
 * Cómo son las variantes de la categoría: variant_kind (color, motif o none)
 * y by_model (por modelo de iPhone o universal). null = hereda de la de arriba.
 * También home_image_url: la foto de su mosaico en la home (null = sin foto).
 * Y el descuento de la categoría (Tienda › Descuentos): discount_percent,
 * discount_active, discount_ends_at (null = sin fecha de fin) y discount_label.
 */
export async function PATCH(request: NextRequest, ctx: RouteContext<"/api/categories/[id]">) {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(400, "id debe ser un uuid valido");

  const body = await readJsonBody(request);
  const { variant_kind, by_model, home_image_url } = body;
  const { discount_percent, discount_active, discount_ends_at, discount_label } = body;
  const fields: Record<string, unknown> = {};

  if (variant_kind !== undefined) {
    if (variant_kind !== null && (typeof variant_kind !== "string" || !KINDS.includes(variant_kind))) {
      return jsonError(400, "variant_kind debe ser color, motif, none o null (hereda)");
    }
    fields.variant_kind = variant_kind;
  }
  if (by_model !== undefined) {
    if (by_model !== null && typeof by_model !== "boolean") {
      return jsonError(400, "by_model debe ser true, false o null (hereda)");
    }
    fields.by_model = by_model;
  }
  if (home_image_url !== undefined) {
    if (home_image_url !== null && !isStoreImageUrl(home_image_url)) {
      return jsonError(400, "home_image_url tiene que ser una foto subida desde Tienda (o null)");
    }
    fields.home_image_url = home_image_url;
  }
  if (discount_percent !== undefined) {
    if (
      typeof discount_percent !== "number" ||
      !Number.isInteger(discount_percent) ||
      discount_percent < 0 ||
      discount_percent > MAX_CATEGORY_DISCOUNT
    ) {
      return jsonError(400, `El descuento tiene que ser un número entero entre 0 y ${MAX_CATEGORY_DISCOUNT}`);
    }
    fields.discount_percent = discount_percent;
  }
  if (discount_active !== undefined) {
    if (typeof discount_active !== "boolean") return jsonError(400, "discount_active debe ser true o false");
    if (discount_active && discount_percent === 0) {
      return jsonError(400, "Para activar el descuento poné un porcentaje mayor a 0");
    }
    fields.discount_active = discount_active;
  }
  if (discount_ends_at !== undefined) {
    if (discount_ends_at !== null && (typeof discount_ends_at !== "string" || Number.isNaN(Date.parse(discount_ends_at)))) {
      return jsonError(400, "La fecha de fin no es válida");
    }
    fields.discount_ends_at = discount_ends_at;
  }
  if (discount_label !== undefined) {
    const label = typeof discount_label === "string" ? discount_label.trim() : discount_label;
    if (label !== null && (typeof label !== "string" || label.length > MAX_DISCOUNT_LABEL)) {
      return jsonError(400, `El texto del cartel puede tener hasta ${MAX_DISCOUNT_LABEL} caracteres`);
    }
    fields.discount_label = label || null;
  }
  if (Object.keys(fields).length === 0) return jsonError(400, "No hay nada para cambiar");

  const { data: before } = await supabaseAdmin().from("categories").select("home_image_url").eq("id", id).maybeSingle();

  const { data, error } = await supabaseAdmin()
    .from("categories")
    .update(fields)
    .eq("id", id)
    .select(`id, name, slug, parent_id, sort_order, variant_kind, by_model, home_image_url, ${DISCOUNT_COLUMNS}`)
    .maybeSingle();

  if (error) return jsonError(500, error.message);
  if (!data) return jsonError(404, "Esa categoría no existe.");
  if (home_image_url !== undefined && before?.home_image_url && before.home_image_url !== home_image_url) {
    await removeStoreImage(before.home_image_url);
  }
  return jsonData(data);
}
