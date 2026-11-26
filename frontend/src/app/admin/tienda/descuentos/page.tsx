"use client";

import { useEffect, useState } from "react";
import PriceTag from "@/components/PriceTag";
import { AdminApiError, getAdminCategories, updateCategory, type AdminCategory } from "@/lib/adminApi";
import {
  MAX_CATEGORY_DISCOUNT,
  MAX_DISCOUNT_LABEL,
  activeDiscount,
  discountedPrice,
} from "@/lib/discounts";
import AdminLoading from "../../AdminLoading";
import AdminNotice from "../../AdminNotice";
import {
  ADMIN_CARD,
  ADMIN_INPUT,
  ADMIN_LABEL,
  ADMIN_PAGE_SUBTITLE,
  ADMIN_PAGE_TITLE,
  ADMIN_SECTION_TITLE,
  ADMIN_TEXT_MUTED,
  adminBadge,
  adminButton,
} from "../../adminStyles";

const EXAMPLE_PRICE = 10000;
// Argentina no cambia de hora: UTC-3 todo el año.
const OFFSET_MS = 3 * 60 * 60 * 1000;

/** De lo que guarda la base a lo que muestra el campo (hora de Argentina). */
const toInput = (iso: string | null) => (iso ? new Date(Date.parse(iso) - OFFSET_MS).toISOString().slice(0, 16) : "");
const fromInput = (value: string) => (value ? new Date(`${value}:00-03:00`).toISOString() : null);

function errorMessage(err: unknown) {
  return err instanceof AdminApiError ? err.message : "No se pudo conectar con el servidor.";
}

function DiscountCard({
  category,
  onSaved,
  onError,
}: {
  category: AdminCategory;
  onSaved: (fresh: AdminCategory) => void;
  onError: (message: string) => void;
}) {
  const [percent, setPercent] = useState(String(category.discount_percent || 15));
  const [label, setLabel] = useState(category.discount_label ?? "Black Friday");
  const [ends, setEnds] = useState(toInput(category.discount_ends_at));
  const [saving, setSaving] = useState(false);

  const on = category.discount_active;
  const running = activeDiscount(category) !== null;
  const value = Number(percent);
  const valid = Number.isInteger(value) && value >= 1 && value <= MAX_CATEGORY_DISCOUNT;
  const id = `descuento-${category.id}`;

  async function save(active: boolean) {
    // Apagar no valida lo escrito: se guarda solo el interruptor.
    if (active && !valid) return onError(`Poné un porcentaje entre 1 y ${MAX_CATEGORY_DISCOUNT}.`);
    const endsAt = fromInput(ends);
    if (active && endsAt && Date.parse(endsAt) <= Date.now()) {
      return onError("La fecha de fin ya pasó: cambiala o dejala vacía.");
    }
    setSaving(true);
    try {
      const res = await updateCategory(
        category.id,
        active
          ? { discount_active: true, discount_percent: value, discount_label: label.trim() || null, discount_ends_at: endsAt }
          : { discount_active: false },
      );
      onSaved({ ...category, ...res.data });
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className={`${ADMIN_CARD} flex flex-col gap-4`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className={ADMIN_SECTION_TITLE}>Fundas · {category.name}</h2>
        <span className={adminBadge(running ? "ok" : on ? "warn" : "neutral")}>
          {running ? "Activo" : on ? "Terminó" : "Apagado"}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor={`${id}-pct`} className={ADMIN_LABEL}>
            Descuento (%)
          </label>
          <input
            id={`${id}-pct`}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_CATEGORY_DISCOUNT}
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
            className={ADMIN_INPUT}
          />
        </div>
        <div>
          <label htmlFor={`${id}-label`} className={ADMIN_LABEL}>
            Texto del cartel
          </label>
          <input
            id={`${id}-label`}
            maxLength={MAX_DISCOUNT_LABEL}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Oferta"
            className={ADMIN_INPUT}
          />
        </div>
        <div>
          <label htmlFor={`${id}-ends`} className={ADMIN_LABEL}>
            Termina el <span className="font-normal text-admin-muted">(opcional)</span>
          </label>
          <input
            id={`${id}-ends`}
            type="datetime-local"
            value={ends}
            onChange={(e) => setEnds(e.target.value)}
            className={ADMIN_INPUT}
          />
        </div>
      </div>

      {valid && (
        <div className="flex items-center gap-4 rounded-md border border-admin-border bg-paper p-3">
          <span className="rounded-full bg-ink px-2.5 py-1.5 text-[11px] font-semibold uppercase leading-none tracking-[0.08em] text-paper">
            {label.trim() || "Oferta"} −{value}%
          </span>
          <PriceTag price={discountedPrice(EXAMPLE_PRICE, value)} listPrice={EXAMPLE_PRICE} />
          <span className={ADMIN_TEXT_MUTED}>Así se ve una funda de $10.000.</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={saving} onClick={() => save(true)} className={adminButton("primary", "md")}>
          {saving ? "Guardando…" : on ? "Guardar cambios" : "Activar descuento"}
        </button>
        {on && (
          <button type="button" disabled={saving} onClick={() => save(false)} className={adminButton("dangerOutline", "md")}>
            Apagar
          </button>
        )}
      </div>
    </li>
  );
}

/** Tienda › Descuentos: la rebaja de cada tipo de funda. */
export default function DescuentosPage() {
  const [categories, setCategories] = useState<AdminCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    getAdminCategories()
      .then((res) => {
        if (!ignore) setCategories(res.data);
      })
      .catch((err) => {
        if (!ignore) setError(errorMessage(err));
      });
    return () => {
      ignore = true;
    };
  }, []);

  const cases = categories?.find((c) => c.slug === "fundas" && c.parent_id === null);
  // Diseño primero: es la que se suele rebajar.
  const types = (categories ?? [])
    .filter((c) => cases && c.parent_id === cases.id)
    .sort((a, b) => Number(b.slug === "diseno") - Number(a.slug === "diseno") || a.sort_order - b.sort_order);

  return (
    <div className="flex max-w-[1000px] flex-col gap-5">
      <div>
        <h1 className={ADMIN_PAGE_TITLE}>Descuentos</h1>
        <p className={ADMIN_PAGE_SUBTITLE}>
          Rebaja todas las fundas de un tipo en la tienda web, con el precio original tachado. Tus precios no cambian y
          las ventas de “Nueva venta” siguen al precio de lista. La fecha de fin es hora de Argentina.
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

      {!categories ? (
        !error && <AdminLoading />
      ) : (
        <ul className="flex flex-col gap-4">
          {types.map((category) => (
            <DiscountCard
              key={category.id}
              category={category}
              onSaved={(fresh) => {
                setCategories((prev) => (prev ?? []).map((c) => (c.id === fresh.id ? fresh : c)));
                setError(null);
                setNotice(
                  fresh.discount_active
                    ? `${fresh.name}: ${fresh.discount_percent}% de descuento guardado. Ya se ve en la tienda.`
                    : `${fresh.name}: descuento apagado.`,
                );
              }}
              onError={(message) => {
                setNotice(null);
                setError(message);
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
