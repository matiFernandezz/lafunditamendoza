"use client";

import { useSyncExternalStore } from "react";

// Carrito de la tienda, guardado en el navegador (localStorage). No reserva
// nada: el stock se aparta recién al confirmar la compra (reserva web).

export type CartItem = {
  variantId: string;
  productId: string;
  name: string;
  /** "iPhone 15 · rojo" (vacío si es universal y de color único). */
  detail: string;
  price: number;
  /** Precio de lista, si se agregó rebajado: se muestra tachado. */
  listPrice?: number | null;
  quantity: number;
  /** Stock que había al agregarlo: tope del +. */
  max: number;
  image: string | null;
};

const KEY = "lf-cart";
const EMPTY: CartItem[] = [];
let cache: CartItem[] | null = null;
const listeners = new Set<() => void>();

function read(): CartItem[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    cache = Array.isArray(parsed) ? parsed : EMPTY;
  } catch {
    cache = EMPTY;
  }
  return cache;
}

function write(next: CartItem[]) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Sin storage (modo privado estricto): el carrito vive mientras dure la pestaña.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Otra pestaña cambió el carrito.
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// Cupón aplicado en el carrito: el porcentaje es solo para mostrarlo; al reservar
// el servidor lo vuelve a validar y es el que fija el descuento.
// minAmount: el cupón solo vale si el total de los productos es MAYOR a ese monto (0 = sin mínimo).
export type CartCoupon = { code: string; percent: number; minAmount: number };

const COUPON_KEY = "lf-cart-coupon";
let couponCache: CartCoupon | null | undefined;
const couponListeners = new Set<() => void>();

function readCoupon(): CartCoupon | null {
  if (couponCache !== undefined) return couponCache;
  try {
    const parsed = JSON.parse(localStorage.getItem(COUPON_KEY) ?? "null");
    couponCache =
      parsed && typeof parsed.code === "string" && typeof parsed.percent === "number"
        ? { ...parsed, minAmount: typeof parsed.minAmount === "number" ? parsed.minAmount : 0 }
        : null;
  } catch {
    couponCache = null;
  }
  return couponCache ?? null;
}

function writeCoupon(next: CartCoupon | null) {
  couponCache = next;
  try {
    if (next) localStorage.setItem(COUPON_KEY, JSON.stringify(next));
    else localStorage.removeItem(COUPON_KEY);
  } catch {
    // Sin storage: el cupón vive mientras dure la pestaña.
  }
  couponListeners.forEach((l) => l());
}

function subscribeCoupon(listener: () => void) {
  couponListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === COUPON_KEY) {
      couponCache = undefined;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    couponListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Pone en el carrito los precios de hoy: lo guardado puede ser de antes de que
 * empiece o termine un descuento. Si falla queda como estaba (al reservar, el
 * precio lo fija el servidor igual).
 */
export async function refreshCartPrices(): Promise<void> {
  const ids = read().map((i) => i.variantId);
  if (ids.length === 0) return;
  try {
    const res = await fetch("/api/tienda/precios", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variant_ids: ids }),
    });
    if (!res.ok) return;
    const json = (await res.json()) as { data: { variant_id: string; price: number; list_price: number | null }[] };
    const prices = new Map(json.data.map((p) => [p.variant_id, p]));
    write(
      read().map((item) => {
        const now = prices.get(item.variantId);
        return now ? { ...item, price: now.price, listPrice: now.list_price } : item;
      }),
    );
  } catch {
    // Sin conexión: se ven los precios guardados.
  }
}

export function useCart() {
  const items = useSyncExternalStore(subscribe, read, () => EMPTY);
  const coupon = useSyncExternalStore(subscribeCoupon, readCoupon, () => null);
  const total = items.reduce((sum, i) => sum + i.quantity * i.price, 0);
  // Lo que se ahorra por precios rebajados (sin contar el cupón).
  const savings = items.reduce((sum, i) => sum + i.quantity * Math.max(0, (i.listPrice ?? i.price) - i.price), 0);
  // Mismo redondeo que el servidor: al peso más cercano.
  // El cupón con compra mínima no descuenta hasta superarla (el servidor lo vuelve a controlar).
  const couponApplies = coupon !== null && total > coupon.minAmount;
  const discount = coupon && couponApplies ? Math.round((total * coupon.percent) / 100) : 0;

  return {
    items,
    count: items.reduce((sum, i) => sum + i.quantity, 0),
    /** Suma de los productos, sin descuento. */
    total,
    savings,
    coupon,
    /** false si el cupón está puesto pero el carrito todavía no supera su compra mínima. */
    couponApplies,
    discount,
    /** Lo que se paga: el total menos el descuento del cupón. */
    payable: total - discount,
    applyCoupon: writeCoupon,
    removeCoupon: () => writeCoupon(null),
    quantityOf: (variantId: string) => items.find((i) => i.variantId === variantId)?.quantity ?? 0,
    add(item: Omit<CartItem, "quantity">) {
      const current = read();
      const existing = current.find((i) => i.variantId === item.variantId);
      write(
        existing
          ? current.map((i) =>
              i.variantId === item.variantId
                ? { ...i, ...item, quantity: Math.min(item.max, i.quantity + 1) }
                : i,
            )
          : [...current, { ...item, quantity: 1 }],
      );
    },
    setQuantity(variantId: string, quantity: number) {
      write(read().map((i) => (i.variantId === variantId ? { ...i, quantity } : i)));
    },
    remove(variantId: string) {
      write(read().filter((i) => i.variantId !== variantId));
    },
    clear() {
      write([]);
      writeCoupon(null);
    },
  };
}
