// Pruebas de cupones con compra mínima: el aviso de /api/tienda/cupon, el
// rechazo (422) de una reserva que no supera el mínimo y el descuento cuando sí.
//
// Requisitos: Supabase local arriba con las migraciones aplicadas y el
// frontend corriendo (`npm run dev`). Uso, desde /frontend:
//
//   npm run test:cupones
//
// Solo corre contra un Supabase LOCAL. Crea un cupón propio y lo deja inactivo.

import { createClient } from "@supabase/supabase-js";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Sin .env.local: se usan las variables del entorno.
}

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !SECRET_KEY) {
  console.error("Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SECRET_KEY.");
  process.exit(2);
}
if (!["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname)) {
  console.error("Este script crea datos: solo corre contra Supabase LOCAL.");
  process.exit(2);
}

const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false } });
const CODE = `TEST${Date.now().toString(36).toUpperCase()}`;
const NO_MIN = `${CODE}S`;
const MIN = 10000;

let ok = 0;
let fail = 0;
function check(name, condition, detail = "") {
  if (condition) {
    ok++;
    console.log(`  OK   ${name}`);
  } else {
    fail++;
    console.log(`  FALLA ${name} ${detail}`);
  }
}

async function post(path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const orders = [];
async function reserve(items, coupon) {
  const r = await post("/api/tienda/reservas", {
    customer_name: "Prueba cupón",
    customer_phone: "261 555 1234",
    items,
    coupon_code: coupon,
  });
  if (r.status === 201) orders.push(r.json.data);
  return r;
}

async function main() {
  const { data: variants } = await admin
    .from("product_variants")
    .select("id, price, stock_quantity, product:products!inner(active, category_id)")
    .eq("active", true)
    .eq("product.active", true)
    .gt("stock_quantity", 5)
    .gt("price", 0)
    .order("price");
  if (!variants || variants.length < 2) throw new Error("No hay variantes con stock para probar.");
  // Una compra de $ cualquiera: se arma con cantidades hasta quedar por encima o por debajo del mínimo.
  const cheap = variants[0];
  const priceOf = async (items) => {
    const { data } = await admin.rpc("discounted_price", { p_price: cheap.price, p_category_id: cheap.product.category_id });
    return Number(data) * items;
  };
  const unit = await priceOf(1);
  const qtyBelow = Math.max(1, Math.floor(MIN / unit)); // subtotal <= MIN
  const qtyAbove = qtyBelow + 1; // subtotal > MIN
  if (qtyAbove > 10 || qtyAbove > cheap.stock_quantity) throw new Error("La variante elegida no alcanza para la prueba.");
  console.log(`Variante de $ ${unit}: ${qtyBelow} u. = $ ${unit * qtyBelow}, ${qtyAbove} u. = $ ${unit * qtyAbove}`);
  const exact = unit * qtyBelow === MIN;

  const now = Date.now();
  const { error } = await admin.from("coupons").insert([
    { code: CODE, percent: 15, min_amount: MIN, starts_at: new Date(now - 60000).toISOString(), expires_at: new Date(now + 3600000).toISOString() },
    { code: NO_MIN, percent: 10, min_amount: 0, starts_at: new Date(now - 60000).toISOString(), expires_at: new Date(now + 3600000).toISOString() },
  ]);
  if (error) throw error;

  console.log("\n1. Aviso del carrito");
  const info = await post("/api/tienda/cupon", { code: CODE.toLowerCase() });
  check("el cupón se valida sin importar mayúsculas", info.status === 200 && info.json.data.code === CODE);
  check("devuelve el 15% y la compra mínima", info.json?.data?.percent === 15 && Number(info.json?.data?.min_amount) === MIN);
  const infoNoMin = await post("/api/tienda/cupon", { code: NO_MIN });
  check("un cupón sin mínimo devuelve min_amount 0", Number(infoNoMin.json?.data?.min_amount) === 0);

  console.log("\n2. Reserva que no supera el mínimo");
  const stockBefore = (await admin.from("product_variants").select("stock_quantity").eq("id", cheap.id).single()).data.stock_quantity;
  const below = await reserve([{ variant_id: cheap.id, quantity: qtyBelow }], CODE);
  check("se rechaza con 422", below.status === 422, `(fue ${below.status})`);
  check("el mensaje dice el mínimo", /10\.000/.test(below.json?.error ?? ""), `(${below.json?.error})`);
  const stockAfter = (await admin.from("product_variants").select("stock_quantity").eq("id", cheap.id).single()).data.stock_quantity;
  check("no toca el stock", stockAfter === stockBefore);
  if (exact) {
    check("justo en el mínimo tampoco vale (tiene que superarlo)", below.status === 422);
  }

  console.log("\n3. Reserva que supera el mínimo");
  const above = await reserve([{ variant_id: cheap.id, quantity: qtyAbove }], CODE);
  check("se crea (201)", above.status === 201, `(fue ${above.status}: ${above.json?.error})`);
  const subtotal = unit * qtyAbove;
  const o = above.json?.data;
  check("descuenta el 15%", Number(o?.discount_amount) === Math.round((subtotal * 15) / 100), `(${o?.discount_amount})`);
  check("el total es subtotal - descuento", Number(o?.total_amount) === subtotal - Math.round((subtotal * 15) / 100));
  check("guarda el cupón", o?.coupon_code === CODE && o?.discount_percent === 15);

  console.log("\n4. Sin cupón y cupón sin mínimo");
  const plain = await reserve([{ variant_id: cheap.id, quantity: 1 }], null);
  check("sin cupón no cambia nada", plain.status === 201 && Number(plain.json.data.discount_amount) === 0);
  const noMin = await reserve([{ variant_id: cheap.id, quantity: 1 }], NO_MIN);
  check("un cupón sin mínimo vale en cualquier compra", noMin.status === 201 && noMin.json.data.discount_percent === 10);

  console.log(`\n${ok}/${ok + fail} pruebas OK`);
}

try {
  await main();
} catch (e) {
  fail++;
  console.error("\nEl script se cortó:", e);
} finally {
  for (const o of orders) {
    await admin.rpc("cancel_web_order", { p_order_id: o.id, p_reason: "prueba de cupones" });
  }
  await admin.from("coupons").update({ active: false }).in("code", [CODE, NO_MIN]);
}
process.exit(fail > 0 ? 1 : 0);
