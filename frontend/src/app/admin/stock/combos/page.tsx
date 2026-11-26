"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  AdminApiError,
  addProductImage,
  deleteProductImage,
  getAdminCategories,
  getAdminIphoneModels,
  getAdminProducts,
  reorderProductImages,
  saveCaseGlassCombo,
  type AdminCategory,
  type AdminIphoneModel,
  type AdminProduct,
} from "@/lib/adminApi";
import AdminLoading from "../../AdminLoading";
import AdminNotice from "../../AdminNotice";
import {
  ADMIN_CARD,
  ADMIN_INPUT,
  ADMIN_LABEL,
  ADMIN_PAGE_SUBTITLE,
  ADMIN_PAGE_TITLE,
  ADMIN_SECTION_TITLE,
  ADMIN_TEXTAREA,
  ADMIN_TEXT_MUTED,
  adminButton,
} from "../../adminStyles";
import { PickPhotoButton } from "../../tienda/storeUi";
import { STOCK_CHANGED } from "../stockData";

// Desde esta línea de iPhone vale el precio "nuevo" (igual que en la base).
const NEW_LINE = 17;

type Data = { products: AdminProduct[]; categories: AdminCategory[]; models: AdminIphoneModel[] };

async function loadData(): Promise<Data> {
  const [products, categories, models] = await Promise.all([
    getAdminProducts(),
    getAdminCategories(),
    getAdminIphoneModels(),
  ]);
  return {
    products: products.data,
    categories: categories.data,
    models: [...models.data].sort((a, b) => a.sort_order - b.sort_order),
  };
}

const lineOf = (name: string) => Number(name.match(/^iPhone (\d+)/)?.[1] ?? 0);

function errorMessage(err: unknown) {
  return err instanceof AdminApiError ? err.message : "No se pudo conectar con el servidor.";
}

/** La portada es la primera foto sin color del combo. */
const coverOf = (combo: AdminProduct | null) =>
  combo?.product_images.find((img) => img.color_id === null && img.motif_id === null) ?? null;

/** Sube la foto, la deja primera (portada) y saca la portada anterior. */
async function setCover(productId: string, file: File, combo: AdminProduct | null) {
  const previous = coverOf(combo);
  const added = await addProductImage(productId, file);
  const others = (combo?.product_images ?? []).filter((img) => img.id !== previous?.id).map((img) => img.id);
  if (previous) await deleteProductImage(productId, previous.id);
  if (others.length > 0) await reorderProductImages(productId, [added.data.id, ...others]);
}

/**
 * La foto con la que abre el combo en la tienda (ficha y tarjetas). En un combo
 * nuevo queda elegida y se sube al crearlo; en uno ya creado, se sube al momento.
 */
function CoverPhoto({
  url,
  busy,
  onPick,
  onRemove,
  onError,
}: {
  url: string | null;
  busy: boolean;
  onPick: (file: File) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}) {
  return (
    <div>
      <span className={ADMIN_LABEL}>Foto de portada</span>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex size-28 shrink-0 items-center justify-center overflow-hidden rounded-md border border-admin-border bg-admin-bg">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- vista previa de la foto tal cual.
            <img src={url} alt="Portada del combo" className="size-full object-cover" />
          ) : (
            <span className={ADMIN_TEXT_MUTED}>Sin foto</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className={ADMIN_TEXT_MUTED}>
            Es la que se ve al principio. Cuando eligen modelo o color, se muestra la funda de ese color. Cuadrada queda
            mejor.
          </p>
          <div className="flex flex-wrap gap-2">
            <PickPhotoButton disabled={busy} onError={onError} onPick={onPick}>
              {url ? "Cambiar foto" : "Subir foto"}
            </PickPhotoButton>
            {url && (
              <button type="button" disabled={busy} onClick={onRemove} className={adminButton("ghost", "sm")}>
                Quitar
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function ComboForm({
  combo,
  data,
  onSaved,
  onError,
}: {
  /** null = combo nuevo. */
  combo: AdminProduct | null;
  data: Data;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const modelName = new Map(data.models.map((m) => [m.id, m.name]));
  const priceFor = (isNew: boolean) => {
    const variant = combo?.product_variants.find(
      (v) => v.iphone_model_id && lineOf(modelName.get(v.iphone_model_id) ?? "") >= NEW_LINE === isNew,
    );
    return variant ? String(variant.price) : "";
  };

  // Las partes salen de las categorías de siempre; si ya hay una elegida de otra, también aparece.
  const optionsIn = (slugs: (slug: string) => boolean, current: string | null | undefined) => {
    const ids = new Set(data.categories.filter((c) => slugs(c.slug)).map((c) => c.id));
    return data.products.filter((p) => (!p.combo_case_id && ids.has(p.category_id)) || p.id === current);
  };
  const cases = optionsIn((s) => s === "silicona" || s === "transparentes" || s === "diseno", combo?.combo_case_id);
  const glasses = optionsIn((s) => s === "vidrios-templados", combo?.combo_glass_id);
  const silicone = data.categories.find((c) => c.slug === "silicona");

  const [name, setName] = useState(combo?.name ?? "Combo Silicone Case + Vidrio Templado");
  const [description, setDescription] = useState(combo?.description ?? "");
  const [caseId, setCaseId] = useState(
    combo?.combo_case_id ?? cases.find((p) => p.category_id === silicone?.id)?.id ?? "",
  );
  const [glassId, setGlassId] = useState(
    combo?.combo_glass_id ?? glasses.find((p) => p.name.includes("9D"))?.id ?? glasses[0]?.id ?? "",
  );
  const [priceBase, setPriceBase] = useState(priceFor(false));
  const [priceNew, setPriceNew] = useState(priceFor(true));
  const [saving, setSaving] = useState(false);
  // Combo nuevo: la portada elegida espera a que el combo exista.
  const [pending, setPending] = useState<{ file: File; url: string } | null>(null);
  const cover = coverOf(combo);
  const id = combo?.id ?? "nuevo";

  // Modelos que tienen la funda pero no el vidrio: quedan sin combo.
  const modelsOf = (productId: string) =>
    new Set(data.products.find((p) => p.id === productId)?.product_variants.map((v) => v.iphone_model_id));
  const withGlass = modelsOf(glassId);
  const withCase = modelsOf(caseId);
  const without = caseId && glassId ? data.models.filter((m) => withCase.has(m.id) && !withGlass.has(m.id)) : [];
  const inStock = combo?.product_variants.filter((v) => v.stock_quantity > 0).length ?? 0;

  async function changeCover(action: () => Promise<void>, message: string) {
    setSaving(true);
    try {
      await action();
      onSaved(message);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function pickCover(file: File) {
    if (combo) {
      void changeCover(() => setCover(combo.id, file, combo), "Portada guardada: ya se ve así en la tienda.");
      return;
    }
    if (pending) URL.revokeObjectURL(pending.url);
    setPending({ file, url: URL.createObjectURL(file) });
  }

  function removeCover() {
    if (combo && cover) {
      void changeCover(() => deleteProductImage(combo.id, cover.id), "Portada quitada.");
      return;
    }
    if (pending) URL.revokeObjectURL(pending.url);
    setPending(null);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!caseId || !glassId) return onError("Elegí la funda y el vidrio.");
    if (!(Number(priceBase) > 0) || !(Number(priceNew) > 0)) return onError("Poné los dos precios.");
    setSaving(true);
    try {
      const res = await saveCaseGlassCombo({
        product_id: combo?.id,
        name: name.trim(),
        description: description.trim(),
        case_product_id: caseId,
        glass_product_id: glassId,
        price_base: Number(priceBase),
        price_new: Number(priceNew),
      });
      // El combo ya quedó creado: si la foto falla, se avisa y se sube desde su tarjeta.
      let photoFailed = false;
      if (pending) {
        try {
          await setCover(res.data.id, pending.file, null);
        } catch {
          photoFailed = true;
        }
      }
      window.dispatchEvent(new Event(STOCK_CHANGED));
      onSaved(
        `${combo ? "Combo actualizado" : "Combo creado"}: ${res.data.variants} combinaciones de modelo y color, ${res.data.in_stock} con stock.` +
          (photoFailed ? " La foto de portada no se pudo subir: probá de nuevo desde el combo." : ""),
      );
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const select = (
    label: string,
    key: string,
    value: string,
    onChange: (value: string) => void,
    options: AdminProduct[],
  ) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={ADMIN_LABEL}>
        {label}
      </label>
      <select id={`${id}-${key}`} value={value} onChange={(e) => onChange(e.target.value)} className={ADMIN_INPUT}>
        <option value="">Elegí…</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );

  const price = (label: string, key: string, value: string, onChange: (value: string) => void) => (
    <div>
      <label htmlFor={`${id}-${key}`} className={ADMIN_LABEL}>
        {label}
      </label>
      <input
        id={`${id}-${key}`}
        type="number"
        inputMode="numeric"
        min={1}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="$"
        className={ADMIN_INPUT}
      />
    </div>
  );

  return (
    <form onSubmit={submit} className={`${ADMIN_CARD} flex flex-col gap-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={ADMIN_SECTION_TITLE}>{combo ? combo.name : "Combo nuevo"}</h2>
        {combo && (
          <Link href={`/admin/stock/producto/${combo.id}`} className={adminButton("secondary", "sm")}>
            Más fotos y publicación
          </Link>
        )}
      </div>
      {combo && (
        <p className={ADMIN_TEXT_MUTED}>
          {combo.product_variants.length} combinaciones de modelo y color, {inStock} con stock.
          {!combo.active && " Está oculto en la tienda."}
        </p>
      )}

      <CoverPhoto
        url={combo ? (cover?.url ?? null) : (pending?.url ?? null)}
        busy={saving}
        onPick={pickCover}
        onRemove={removeCover}
        onError={onError}
      />

      <div>
        <label htmlFor={`${id}-name`} className={ADMIN_LABEL}>
          Nombre
        </label>
        <input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} className={ADMIN_INPUT} />
      </div>
      <div>
        <label htmlFor={`${id}-description`} className={ADMIN_LABEL}>
          Descripción <span className="font-normal text-admin-muted">(opcional)</span>
        </label>
        <textarea
          id={`${id}-description`}
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className={ADMIN_TEXTAREA}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {select("Funda (pone los colores y las fotos)", "case", caseId, setCaseId, cases)}
        {select("Vidrio templado", "glass", glassId, setGlassId, glasses)}
        {price("Precio hasta el iPhone 16 Pro Max", "base", priceBase, setPriceBase)}
        {price("Precio de la línea 17 y 18", "new", priceNew, setPriceNew)}
      </div>

      {without.length > 0 && (
        <p className={ADMIN_TEXT_MUTED}>
          Sin combo porque no tienen ese vidrio: {without.map((m) => m.name).join(", ")}. Si lo cargás, tocá “Actualizar
          combo”.
        </p>
      )}

      <div>
        <button type="submit" disabled={saving} className={adminButton("primary", "md")}>
          {saving ? "Armando…" : combo ? "Actualizar combo" : "Crear combo"}
        </button>
      </div>
    </form>
  );
}

/** Stock › Combos funda + vidrio. */
export default function CombosPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let ignore = false;
    loadData()
      .then((result) => {
        if (!ignore) setData(result);
      })
      .catch((err) => {
        if (!ignore) setError(errorMessage(err));
      });
    return () => {
      ignore = true;
    };
  }, []);

  const combos = data?.products.filter((p) => p.combo_case_id) ?? [];

  function saved(message: string) {
    setError(null);
    setNotice(message);
    setAdding(false);
    loadData()
      .then(setData)
      .catch((err) => setError(errorMessage(err)));
  }

  function failed(message: string) {
    setNotice(null);
    setError(message);
  }

  return (
    <div className="flex max-w-[1000px] flex-col gap-5">
      <div>
        <h1 className={ADMIN_PAGE_TITLE}>Combos funda + vidrio</h1>
        <p className={ADMIN_PAGE_SUBTITLE}>
          El cliente elige modelo y color; el vidrio de ese modelo va solo. El stock es el de las partes. Si sumás
          colores o modelos nuevos a la funda, tocá “Actualizar combo”.
        </p>
      </div>

      {notice && (
        <AdminNotice kind="ok" onClose={() => setNotice(null)}>
          {notice}
        </AdminNotice>
      )}
      {error && (
        <AdminNotice kind="danger" onClose={() => setError(null)}>
          {error}
        </AdminNotice>
      )}

      {!data ? (
        !error && <AdminLoading />
      ) : (
        <>
          {combos.map((combo) => (
            <ComboForm key={combo.id} combo={combo} data={data} onSaved={saved} onError={failed} />
          ))}
          {combos.length === 0 || adding ? (
            <ComboForm combo={null} data={data} onSaved={saved} onError={failed} />
          ) : (
            <div>
              <button type="button" onClick={() => setAdding(true)} className={adminButton("secondary", "md")}>
                Armar otro combo
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
