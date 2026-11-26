// Pruebas de ofertas: fotos del carrusel ocultas, descuento por categoría
// (tienda, reserva y venta) y combos funda + vidrio.
//
// Requisitos: Supabase local arriba con las migraciones aplicadas y el
// frontend corriendo (`npm run dev`). Uso, desde /frontend:
//
//   npm run test:ofertas
//
// Solo corre contra un Supabase LOCAL. Crea sus propios datos y los borra.

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Sin .env.local: se usan las variables del entorno.
}

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

if (!SUPABASE_URL || !ANON_KEY || !SECRET_KEY) {
  console.error("Faltan NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY o SUPABASE_SECRET_KEY.");
  process.exit(2);
}
if (!["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname)) {
  console.error("Este script crea y borra datos: solo corre contra Supabase LOCAL.");
  process.exit(2);
}

const RUN = Date.now().toString(36);
const admin = createClient(SUPABASE_URL, SECRET_KEY, { auth: { persistSession: false } });

const results = [];
let currentGroup = "";
function group(name) {
  currentGroup = name;
  console.log(`\n${name}`);
}
function check(name, ok, detail = "") {
  results.push({ group: currentGroup, name, ok: !!ok });
  console.log(`  ${ok ? "OK  " : "FALLA"} ${name}${!ok && detail ? ` -> ${detail}` : ""}`);
}
const eq = (name, actual, expected) =>
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `esperado ${JSON.stringify(expected)}, vino ${JSON.stringify(actual)}`);

let cookieHeader = "";
async function api(method, path, body, { auth = true } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    redirect: "manual",
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(auth ? { Cookie: cookieHeader } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // No es JSON.
  }
  return { status: res.status, body: json, text };
}

async function signIn(email, password) {
  const jar = new Map();
  const client = createServerClient(SUPABASE_URL, ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
    },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`No se pudo iniciar sesión: ${error.message}`);
  for (let i = 0; i < 50 && jar.size === 0; i++) await new Promise((r) => setTimeout(r, 20));
  cookieHeader = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

const created = { userId: null, products: [], orders: [], sales: [], slides: [], category: null };

async function cleanup() {
  if (created.slides.length) await admin.from("home_slides").delete().in("id", created.slides.filter(Boolean));
  if (created.category) {
    const { id, discount_percent, discount_active, discount_ends_at, discount_label } = created.category;
    await admin.from("categories").update({ discount_percent, discount_active, discount_ends_at, discount_label }).eq("id", id);
  }
  if (created.orders.length) await admin.from("web_orders").delete().in("id", created.orders);
  if (created.sales.length) await admin.from("sales").delete().in("id", created.sales);
  if (created.products.length) await admin.from("products").delete().in("id", created.products);
  if (created.userId) await admin.auth.admin.deleteUser(created.userId);
}

async function newProduct(name, categorySlug, variants) {
  const { data: category } = await admin.from("categories").select("id").eq("slug", categorySlug).single();
  const { data: product, error } = await admin.from("products").insert({ name, category_id: category.id }).select("id").single();
  if (error) throw new Error(error.message);
  created.products.push(product.id);
  created.skuCount = (created.skuCount ?? 0) + 1;
  const rows = variants.map((v, i) => ({ product_id: product.id, sku: `TOF-${RUN}-${created.skuCount}-${i}`, price: 1000, ...v }));
  const { data: inserted, error: vError } = await admin.from("product_variants").insert(rows).select("id, iphone_model_id");
  if (vError) throw new Error(vError.message);
  return { id: product.id, variants: inserted };
}


const page = async (path) => (await fetch(`${BASE_URL}${path}`)).text();

async function reserve(variantId, quantity = 1) {
  const res = await api(
    "POST",
    "/api/tienda/reservas",
    { customer_name: "Prueba Ofertas", customer_phone: "2610000000", items: [{ variant_id: variantId, quantity }] },
    { auth: false },
  );
  if (res.body?.data?.id) created.orders.push(res.body.data.id);
  return res;
}

const currentPrice = async (variantId) =>
  (await api("POST", "/api/tienda/precios", { variant_ids: [variantId] }, { auth: false })).body?.data?.[0];

async function slidesTests() {
  group("1. Carrusel: ocultar una foto");
  const alt = `Slide de prueba ${RUN}`;
  const made = await api("POST", "/api/store/slides", { image_url: `/photos/prueba-${RUN}.jpg`, alt, kind: "foto" });
  eq("agregar foto -> 201 y visible", [made.status, made.body?.data?.visible], [201, true]);
  const id = made.body?.data?.id;
  created.slides.push(id);
  check("la home la muestra", (await page("/")).includes(alt));
  eq(
    "ocultar sin sesión -> 401",
    (await api("PATCH", `/api/store/slides/${id}`, { visible: false }, { auth: false })).status,
    401,
  );
  eq("visible no booleano -> 400", (await api("PATCH", `/api/store/slides/${id}`, { visible: "no" })).status, 400);
  eq("ocultar -> 200", (await api("PATCH", `/api/store/slides/${id}`, { visible: false })).body?.data?.visible, false);
  check("la home ya no la renderiza", !(await page("/")).includes(alt));
  const list = await api("GET", "/api/store/slides");
  check("sigue en el panel", list.body?.data?.some((s) => s.id === id));
  await api("PATCH", `/api/store/slides/${id}`, { visible: true });
  check("al mostrarla vuelve", (await page("/")).includes(alt));
}

async function discountTests(models) {
  group("2. Descuento por categoría");
  const { data: category } = await admin.from("categories").select("*").eq("slug", "diseno").single();
  created.category = category;
  const funda = await newProduct(`Funda Oferta ${RUN}`, "diseno", [
    { iphone_model_id: models.m13, color: "Único", price: 8499, stock_quantity: 10 },
  ]);
  const id = funda.variants[0].id;
  const patch = (body, options) => api("PATCH", `/api/categories/${category.id}`, body, options);

  eq("sin sesión -> 401", (await patch({ discount_active: true }, { auth: false })).status, 401);
  eq("más de 90 -> 400", (await patch({ discount_percent: 95 })).status, 400);
  eq("activar con 0% -> 400", (await patch({ discount_percent: 0, discount_active: true })).status, 400);
  eq("fecha inválida -> 400", (await patch({ discount_ends_at: "mañana" })).status, 400);

  const on = await patch({ discount_percent: 15, discount_active: true, discount_ends_at: null, discount_label: "Black Friday" });
  eq("activar 15% -> 200", on.status, 200);
  eq("la tienda cobra rebajado y guarda el de lista", await currentPrice(id), { variant_id: id, price: 7224, list_price: 8499 });
  const html = await page(`/producto/${funda.id}?modelo=${models.m13}`);
  check("la ficha muestra el cartel", html.includes("Black Friday"));
  check("la ficha muestra el precio tachado", /<s[^>]*>[^<]*8\.499/.test(html));
  const { data: stored } = await admin.from("product_variants").select("price").eq("id", id).single();
  eq("el precio guardado no cambia", Number(stored.price), 8499);

  const order = await reserve(id, 2);
  eq("reservar -> 201 con el total rebajado", [order.status, Number(order.body?.data?.total_amount)], [201, 14448]);
  eq(
    "la reserva guarda ambos precios",
    order.body?.data?.items?.map((i) => [Number(i.unit_price), Number(i.list_price)]),
    [[7224, 8499]],
  );
  eq("marcar pagada -> 200", (await api("POST", `/api/web-orders/${order.body.data.id}/paid`, {})).status, 200);
  const { data: paid } = await admin.from("web_orders").select("sale_id").eq("id", order.body.data.id).single();
  created.sales.push(paid.sale_id);
  const { data: sold } = await admin.from("sale_items").select("unit_price, list_price").eq("sale_id", paid.sale_id);
  eq(
    "la venta llega al panel rebajada",
    sold.map((i) => [Number(i.unit_price), Number(i.list_price)]),
    [[7224, 8499]],
  );

  const counter = await api("POST", "/api/sales", { payment_method: "efectivo", items: [{ variant_id: id, quantity: 1, unit_price: 8499 }] });
  eq("el mostrador sigue al precio de lista", [counter.status, Number(counter.body?.data?.total_amount)], [201, 8499]);
  if (counter.body?.data?.id) created.sales.push(counter.body.data.id);

  await patch({ discount_ends_at: new Date(Date.now() - 60_000).toISOString() });
  eq("vencido: precio normal", await currentPrice(id), { variant_id: id, price: 8499, list_price: null });
  const late = await reserve(id);
  eq("vencido: la reserva cobra normal", Number(late.body?.data?.total_amount), 8499);
  await patch({ discount_ends_at: new Date(Date.now() + 3_600_000).toISOString() });
  eq("con fecha futura vuelve a valer", (await currentPrice(id))?.price, 7224);
  await patch({ discount_active: false });
  eq("apagado: precio normal", (await currentPrice(id))?.price, 8499);
}

async function main() {
  const home = await fetch(BASE_URL).catch(() => null);
  if (!home) throw new Error(`La app no responde en ${BASE_URL}. Levantala con "npm run dev".`);

  const email = `test-ofertas-${RUN}@example.com`;
  const password = `Test-${RUN}-${Math.random().toString(36).slice(2)}`;
  const { data: user, error: userError } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (userError) throw new Error(`No se pudo crear el usuario de prueba: ${userError.message}`);
  created.userId = user.user.id;
  await signIn(email, password);

  const { data: rows } = await admin.from("iphone_models").select("id, name").in("name", ["iPhone 13", "iPhone 17"]);
  const models = {
    m13: rows.find((m) => m.name === "iPhone 13").id,
    m17: rows.find((m) => m.name === "iPhone 17").id,
  };

  await slidesTests();
  await discountTests(models);
}

// La regla de stock compartido crea y sincroniza variantes solas: se apaga
// mientras corren las pruebas y se restaura al final.
const { data: savedStockRule } = await admin.from("stock_share_rule").select("iphone_model_id, group_no");
await admin.from("stock_share_rule").delete().gte("group_no", 0);

let crashed = null;
try {
  await main();
} catch (err) {
  crashed = err;
} finally {
  await cleanup().catch((err) => console.error(`\nNo se pudo limpiar todo: ${err.message}`));
  if (savedStockRule?.length) await admin.from("stock_share_rule").insert(savedStockRule);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${"=".repeat(60)}`);
console.log(`${results.length - failed.length}/${results.length} pruebas OK`);
for (const f of failed) console.log(`  FALLA [${f.group}] ${f.name}`);
if (crashed) console.error(`\nEl script se cortó: ${crashed.stack ?? crashed}`);
process.exit(failed.length > 0 || crashed ? 1 : 0);
