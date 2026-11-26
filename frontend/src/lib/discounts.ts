// Descuento por categoría (panel › Tienda › Descuentos). Sin imports: lo usan
// la tienda y el panel. El cobro lo fija la base (discounted_price), con el
// mismo redondeo.

export type CategoryDiscountFields = {
  discount_percent: number;
  discount_active: boolean;
  discount_ends_at: string | null;
  discount_label: string | null;
};

export const DISCOUNT_COLUMNS = "discount_percent, discount_active, discount_ends_at, discount_label";

export const MAX_CATEGORY_DISCOUNT = 90;
export const MAX_DISCOUNT_LABEL = 30;

export type ActiveDiscount = { percent: number; label: string | null };

/** El descuento que vale ahora para una categoría, o null. */
export function activeDiscount(category: CategoryDiscountFields | null | undefined, now = Date.now()): ActiveDiscount | null {
  if (!category?.discount_active || !(category.discount_percent > 0)) return null;
  if (category.discount_ends_at && now >= Date.parse(category.discount_ends_at)) return null;
  return { percent: category.discount_percent, label: category.discount_label };
}

/** Precio rebajado, al peso más cercano. */
export const discountedPrice = (price: number, percent: number) => Math.round((price * (100 - percent)) / 100);

/** Cuánto se rebajó, en porcentaje entero (para el cartelito). */
export const percentOff = (price: number, listPrice: number) => Math.round(((listPrice - price) / listPrice) * 100);

/** "Black Friday: 15% off en fundas de diseño" (barra de avisos de la home). */
export function discountAnnouncement(categoryName: string, discount: ActiveDiscount): string {
  const text = `${discount.percent}% off en fundas de ${categoryName.toLocaleLowerCase("es")}`;
  return discount.label ? `${discount.label}: ${text}` : text;
}
