import { DISCOUNT_COLUMNS } from "@/lib/discounts";
import { requireAdmin } from "@/lib/server/auth";
import { jsonData, jsonError } from "@/lib/server/http";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;

  const { data, error } = await supabaseAdmin()
    .from("categories")
    .select(`id, name, slug, parent_id, sort_order, variant_kind, by_model, home_image_url, ${DISCOUNT_COLUMNS}`)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) return jsonError(500, error.message);
  return jsonData(data);
}
