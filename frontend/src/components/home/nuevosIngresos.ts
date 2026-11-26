import type { NewArrivalItem } from "@/lib/catalog";
import type { NuevoIngreso } from "./NuevosIngresosApilado";

/**
 * Paneles de "Nuevos ingresos" en el orden del panel › Tienda: la foto
 * recortada y el canto vienen de ahí; nombre y precio (el
 * más bajo con stock) salen del producto, así que siempre están al día.
 */
export function buildNuevosIngresos(items: NewArrivalItem[]): NuevoIngreso[] {
  return items.flatMap(({ product, imageUrl, edgeColor }) => {
    if (product.product_variants.length === 0) return [];
    const cheapest = product.product_variants.reduce((a, b) => (b.price < a.price ? b : a));
    return [
      {
        id: product.id,
        name: product.name,
        price: cheapest.price,
        listPrice: cheapest.list_price,
        href: `/producto/${product.id}`,
        cutoutUrl: imageUrl,
        edgeColor,
      },
    ];
  });
}
