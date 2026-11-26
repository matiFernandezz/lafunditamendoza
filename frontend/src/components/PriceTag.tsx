import { percentOff } from "@/lib/discounts";
import { formatPrice } from "@/lib/format";

const SIZES = {
  /** Listas: carrito, buscador. */
  sm: { price: "text-[15px]", list: "text-xs" },
  /** Tarjetas de producto. */
  md: { price: "text-base", list: "text-[13px]" },
  /** Más vendidas. */
  lg: { price: "text-lg lg:text-[22px]", list: "text-sm" },
  /** Ficha del producto. */
  xl: { price: "text-3xl", list: "text-base" },
} as const;

/**
 * Un precio de la tienda. Con rebaja (listPrice mayor que price): arriba el
 * original tachado con la pastilla del porcentaje, abajo el precio nuevo.
 */
export default function PriceTag({
  price,
  listPrice,
  size = "md",
  from = false,
  align = "start",
  className = "",
}: {
  price: number;
  listPrice?: number | null;
  size?: keyof typeof SIZES;
  /** "desde": el precio cambia según el modelo. */
  from?: boolean;
  align?: "start" | "end";
  className?: string;
}) {
  const sale = typeof listPrice === "number" && listPrice > price;
  const look = SIZES[size];
  return (
    <span className={`flex flex-col font-mono tabular-nums ${align === "end" ? "items-end" : "items-start"} ${className}`}>
      {sale && (
        <span className={`flex items-center gap-2 ${look.list}`}>
          <span className="sr-only">Antes </span>
          <s className="text-graphite">{formatPrice(listPrice)}</s>
          <span className="rounded-full bg-ink px-1.5 py-0.5 text-[11px] font-semibold leading-none text-paper">
            −{percentOff(price, listPrice)}%
          </span>
        </span>
      )}
      <span className={`${look.price} ${sale ? "font-semibold text-ink" : "font-medium"}`}>
        {sale && <span className="sr-only">Ahora </span>}
        {from && <span className="text-[0.7em]">desde </span>}
        {formatPrice(price)}
      </span>
    </span>
  );
}
