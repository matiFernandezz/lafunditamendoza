"use client";

import Image from "@/components/SafeImage";
import Link from "next/link";
import { useState } from "react";
import { coverImage, type Product } from "@/lib/catalog";
import PriceTag from "@/components/PriceTag";
import { firstImageOfColor, productColors, tileDots } from "@/lib/productColors";

// Una card por producto/diseño, nunca una por combinación modelo/color:
// el precio es fijo si todas las variantes visibles cuestan lo mismo
// (ej. ya filtrado por modelo), o "Desde $X" si varía entre modelos.
// Solo muestra la portada (primera imagen); la galería completa es del detalle.
// Piel del diseño: foto en rectángulo simple 4/5, sin caja ni borde; nombre en
// Space Grotesk y precio en mono debajo.
//
// Con varios colores, debajo van puntitos de color (como mucho 5 y "+N"). Son
// informativos: toda la card sigue siendo un solo link. En desktop, pasar el
// mouse por un puntito muestra la foto de ese color, si tiene.
export default function ProductTile({
  product,
  modelId,
}: {
  product: Product;
  modelId?: string;
}) {
  const prices = product.product_variants.map((v) => v.price);
  // La variante más barata: su precio (y el de lista, si está rebajada) va en la card.
  const cheapest = product.product_variants.reduce((a, b) => (b.price < a.price ? b : a));
  const href = modelId ? `/producto/${product.id}?modelo=${modelId}` : `/producto/${product.id}`;
  const colors = productColors(product.product_variants);
  const dots = tileDots(colors);
  const [hoverImage, setHoverImage] = useState<string | null>(null);
  const image = hoverImage ?? coverImage(product);

  return (
    // relative: el texto oculto de los colores (sr-only, absoluto) queda dentro
    // de la tarjeta. Sin esto, en un carrusel se posicionaba contra un contenedor
    // de afuera, el carrusel no lo recortaba y ensanchaba toda la página en el celular.
    <Link href={href} className="group relative block text-ink">
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-rule/40">
        {image ? (
          <Image
            src={image}
            alt={product.name}
            fill
            sizes="(min-width: 768px) 25vw, 50vw"
            quality={90}
            className="object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-graphite">Sin foto</div>
        )}
        {product.discount && (
          <span className="absolute left-2 top-2 rounded-full bg-ink px-2.5 py-1.5 text-[11px] font-semibold uppercase leading-none tracking-[0.08em] text-paper">
            {product.discount.label ?? "Oferta"} −{product.discount.percent}%
          </span>
        )}
        {product.combo && cheapest.list_price && (
          <span className="absolute left-2 top-2 rounded-full bg-ink px-2.5 py-1.5 text-[11px] font-semibold uppercase leading-none tracking-[0.08em] text-paper">
            Combo
          </span>
        )}
      </div>
      <div className="flex flex-col gap-0.5 pt-3">
        <p className="font-display text-card font-semibold leading-heading tracking-tight underline-offset-[3px] group-hover:underline">
          {product.name}
        </p>
        <PriceTag
          price={cheapest.price}
          listPrice={cheapest.list_price}
          from={new Set(prices).size > 1}
          className={cheapest.list_price ? "pt-0.5" : "text-graphite"}
        />
        {dots.shown.length > 0 && (
          <p className="flex items-center gap-1.5 pt-1.5" onMouseLeave={() => setHoverImage(null)}>
            <span className="sr-only">
              {colors.length} colores: {colors.map((c) => c.name).join(", ")}
            </span>
            {dots.shown.map((c) => (
              <span
                key={c.id}
                aria-hidden="true"
                title={c.name}
                onMouseEnter={() => setHoverImage(firstImageOfColor(product.product_images, c.id))}
                style={{ backgroundColor: c.hex }}
                className="block size-3.5 rounded-full border border-ink/25"
              />
            ))}
            {dots.extra > 0 && (
              <span aria-hidden="true" className="text-xs text-graphite">
                +{dots.extra}
              </span>
            )}
          </p>
        )}
      </div>
    </Link>
  );
}
