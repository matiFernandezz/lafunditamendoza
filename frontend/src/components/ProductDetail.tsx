"use client";

import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import PriceTag from "@/components/PriceTag";
import ProductGallery from "@/components/ProductGallery";
import ProductModelPicker, { type PickerModel } from "@/components/ProductModelPicker";
import RelatedProducts from "@/components/RelatedProducts";
import { useCart } from "@/lib/cart";
import { coverImage, type Product, type ProductImage } from "@/lib/catalog";
import {
  MIN_COLORS_FOR_SELECTOR,
  availableColorIds,
  availableMotifIds,
  imagesForColor,
  imagesForMotif,
  initialColor,
  initialMotif,
  productColors,
  productMotifs,
  resolveColor,
  resolveMotif,
} from "@/lib/productColors";
import { STORE_BUTTON, STORE_TEXT_LINK } from "@/lib/storeStyles";


/** Deja `?color=<slug>` (o `?motivo=`) en la URL sin recargar: el link queda compartible. */
function writeToUrl(param: "color" | "motivo", slug: string | undefined) {
  const url = new URL(window.location.href);
  if (slug) url.searchParams.set(param, slug);
  else url.searchParams.delete(param);
  window.history.replaceState(null, "", url);
}

export default function ProductDetail({
  product,
  initialModelId,
  initialColorSlug,
  initialMotifSlug,
  related = [],
  allModels = [],
  modelNote,
}: {
  product: Product;
  /** Todos los modelos de iPhone, en orden: el selector los muestra y atenúa los que no tienen stock. */
  allModels?: PickerModel[];
  /** Aviso gris bajo el selector de modelo; sin texto, no se muestra (la define la página según la categoría). */
  modelNote?: string;
  /** Candidatos para "Completá tu compra", ya ordenados (los arma la página). */
  related?: Product[];
  initialModelId?: string;
  initialColorSlug?: string;
  initialMotifSlug?: string;
}) {
  // Modelos puntuales que este producto realmente tiene (no los 22, solo los
  // que tienen variante propia). Si no hay ninguno, el producto es universal.
  const modelOptions = useMemo(() => {
    const byId = new Map<string, PickerModel>();
    for (const v of product.product_variants) {
      if (v.iphone_model_id && v.iphone_models) {
        byId.set(v.iphone_model_id, { id: v.iphone_model_id, ...v.iphone_models });
      }
    }
    return [...byId.values()].sort((a, b) => a.sort_order - b.sort_order);
  }, [product.product_variants]);

  // Sin ?modelo= en el link, la página abre sin modelo elegido (aunque haya
  // uno solo): se ven todos los colores del producto y, al elegir el modelo,
  // solo los que hay para él.
  const [modelId, setModelId] = useState<string>(
    initialModelId && modelOptions.some((m) => m.id === initialModelId) ? initialModelId : "",
  );
  const needsModel = modelOptions.length > 0 && !modelId;

  // Variantes válidas para el modelo elegido (o todas, si el producto es universal).
  const availableVariants = useMemo(
    () =>
      product.product_variants.filter((v) =>
        modelId ? v.iphone_model_id === modelId || v.iphone_model_id === null : true,
      ),
    [product.product_variants, modelId],
  );

  // Si el producto tiene colores, se eligen con círculos, también cuando hay
  // uno solo. Sin colores queda un chip por opción (una descripción libre).
  const colors = useMemo(() => productColors(product.product_variants), [product.product_variants]);
  const swatches = colors.length > 0;
  // Las variantes que llegan a la tienda ya son solo las que tienen stock.
  const available = useMemo(
    () => availableColorIds(product.product_variants, modelId || null),
    [product.product_variants, modelId],
  );

  const [wantedColorId, setWantedColorId] = useState<string | null>(() =>
    initialColor(colors, availableColorIds(product.product_variants, modelId || null), initialColorSlug),
  );
  // Si el color elegido no hay para este modelo, salta al primero que sí.
  const colorId = swatches ? resolveColor(colors, available, wantedColorId) : null;
  const selectedColor = colors.find((c) => c.id === colorId);

  // Motivos (BATMAN, BOB…): una lista desplegable, con 2 o más. Un producto usa
  // colores o motivos, nunca los dos. Solo se ofrece lo que hay en stock: lo
  // agotado no se muestra, ni en colores ni en motivos.
  const motifList = useMemo(
    () => (swatches ? [] : productMotifs(product.product_variants)),
    [swatches, product.product_variants],
  );
  const motifSelect = motifList.length >= MIN_COLORS_FOR_SELECTOR;
  const availableMotifs = useMemo(
    () => availableMotifIds(product.product_variants, modelId || null),
    [product.product_variants, modelId],
  );
  const [wantedMotifId, setWantedMotifId] = useState<string | null>(() =>
    initialMotif(motifList, availableMotifIds(product.product_variants, modelId || null), initialMotifSlug),
  );
  const motifId = motifSelect ? resolveMotif(motifList, availableMotifs, wantedMotifId) : null;

  const optionLabels = useMemo(
    () => [...new Set(availableVariants.map((v) => v.color).filter((c): c is string => !!c))],
    [availableVariants],
  );
  const [option, setOption] = useState<string>(optionLabels[0] ?? "");

  const selectedVariant = swatches
    ? (availableVariants.find((v) => v.color_ref?.id === colorId) ?? availableVariants[0])
    : motifSelect
      ? (availableVariants.find((v) => v.motif_ref?.id === motifId) ?? availableVariants[0])
      : (availableVariants.find((v) => (option ? v.color === option : true)) ?? availableVariants[0]);

  const selectedModelName = modelOptions.find((m) => m.id === modelId)?.name;

  // Sin modelo elegido, el precio es el más bajo del color u opción que se ve
  // (con "desde" si cambia según el modelo).
  const priceVariants = needsModel
    ? availableVariants.filter((v) =>
        swatches ? v.color_ref?.id === colorId : motifSelect ? v.motif_ref?.id === motifId : true,
      )
    : [];
  const fromPrice = priceVariants.length > 0 ? Math.min(...priceVariants.map((v) => v.price)) : null;
  const pricesVary = priceVariants.some((v) => v.price !== fromPrice);
  const fromListPrice = priceVariants.find((v) => v.price === fromPrice)?.list_price;

  // Fotos del color elegido; sin fotos propias, las generales. Un producto de
  // un solo color también usa las suyas si las tiene.
  const photoColorId = swatches ? colorId : (colors[0]?.id ?? null);
  // Con motivos: las fotos del motivo elegido (o del único que tiene).
  const usesMotifs = motifList.length > 0;
  const photoMotifId = motifSelect ? motifId : (motifList[0]?.id ?? null);
  const galleryImages = useMemo(
    () =>
      usesMotifs
        ? imagesForMotif(product.product_images, photoMotifId)
        : imagesForColor(product.product_images, photoColorId),
    [product.product_images, usesMotifs, photoMotifId, photoColorId],
  );
  // Con selector de color o de motivo, la galería muestra TODAS las fotos del
  // producto en las miniaturas: elegir un color o motivo salta a su foto, y
  // tocar la foto de otro lo elige.
  const multi = swatches || motifSelect;
  // Un combo con foto de portada abre con ella: la del color aparece cuando se
  // elige modelo o color (o si el link ya trae uno).
  const [picked, setPicked] = useState(Boolean(initialModelId || initialColorSlug));
  const showCover =
    product.combo !== null && !picked && product.product_images.some((img) => img.color_id === null);
  const activeGroupId = showCover ? null : swatches ? colorId : motifId;
  // Las miniaturas son las de los colores (o motivos) que hay en stock para el modelo elegido, más
  // las fotos generales (sin color). Cambiar de modelo cambia las miniaturas. Sin modelo elegido,
  // salen los de todos los modelos que tienen stock.
  const thumbnailImages = useMemo(
    () =>
      product.product_images.filter((img) => {
        if (swatches && img.color_id) return available.has(img.color_id);
        if (motifSelect && img.motif_id) return availableMotifs.has(img.motif_id);
        return true;
      }),
    [product.product_images, swatches, motifSelect, available, availableMotifs],
  );

  const cart = useCart();
  // "Agregado" se refiere a la variante que estaba elegida al tocar el botón.
  const [addedVariantId, setAddedVariantId] = useState<string | null>(null);
  const stock = selectedVariant?.stock_quantity ?? 0;
  const inCart = selectedVariant ? cart.quantityOf(selectedVariant.id) : 0;
  const atLimit = stock > 0 && inCart >= stock;

  function handleModelChange(nextModelId: string) {
    setPicked(true);
    setModelId(nextModelId);
    setOption("");
    if (swatches) {
      const next = resolveColor(
        colors,
        availableColorIds(product.product_variants, nextModelId || null),
        wantedColorId,
      );
      writeToUrl("color", colors.find((c) => c.id === next)?.slug);
    }
    if (motifSelect) {
      const next = resolveMotif(
        motifList,
        availableMotifIds(product.product_variants, nextModelId || null),
        wantedMotifId,
      );
      writeToUrl("motivo", motifList.find((m) => m.id === next)?.slug);
    }
  }

  function handleColorChange(id: string) {
    setPicked(true);
    setWantedColorId(id);
    writeToUrl("color", colors.find((c) => c.id === id)?.slug);
  }

  function handleMotifChange(id: string) {
    setWantedMotifId(id);
    writeToUrl("motivo", motifList.find((m) => m.id === id)?.slug);
  }

  // En la galería se pasó a la foto de otro color o motivo: se elige, si hay
  // stock para el modelo. Si no hay, la foto se ve igual y la elección no cambia.
  function handleImageShown(image: ProductImage) {
    if (swatches && image.color_id && image.color_id !== colorId && available.has(image.color_id)) {
      handleColorChange(image.color_id);
    }
    if (motifSelect && image.motif_id && image.motif_id !== motifId && availableMotifs.has(image.motif_id)) {
      handleMotifChange(image.motif_id);
    }
  }

  const [justAdded, setJustAdded] = useState(false);
  const justAddedTimer = useRef<number | undefined>(undefined);

  function handleAdd() {
    if (needsModel || !selectedVariant || stock <= 0 || atLimit) return;
    cart.add({
      variantId: selectedVariant.id,
      productId: product.id,
      name: product.name,
      // Modelo y color o motivo (el texto de la variante es el nombre de
      // cualquiera de los dos): es lo que va en la reserva y en el mensaje de WhatsApp.
      detail: [selectedVariant.iphone_models?.name ?? selectedModelName, selectedVariant.color]
        .filter(Boolean)
        .join(" · "),
      price: selectedVariant.price,
      listPrice: selectedVariant.list_price ?? null,
      max: stock,
      image: galleryImages[0]?.url ?? coverImage(product),
    });
    setAddedVariantId(selectedVariant.id);
    // El botón confirma por un momento con "✓ ¡Agregado!".
    setJustAdded(true);
    window.clearTimeout(justAddedTimer.current);
    justAddedTimer.current = window.setTimeout(() => setJustAdded(false), 1600);
  }

  return (
    // Bloque centrado de 960px (lo pone la página): galería de hasta 520px
    // (miniaturas + foto) y la columna de compra al lado, así el selector y el
    // botón no se estiran a todo el ancho de la pantalla.
    <div className="space-y-16 md:space-y-20">
      <div className="grid gap-8 md:grid-cols-[minmax(0,520px)_minmax(0,1fr)] md:gap-10">
        <ProductGallery
          images={multi ? thumbnailImages : galleryImages}
          alt={product.name}
          activeGroupId={multi ? activeGroupId : undefined}
          onImageShown={multi ? handleImageShown : undefined}
        />

        <div className="space-y-6">
          <div className="space-y-3">
            {product.discount && (
              <p className="inline-flex rounded-full bg-ink px-3 py-1.5 text-xs font-semibold uppercase tracking-label text-paper">
                {product.discount.label ?? "Oferta"} · {product.discount.percent}% off
              </p>
            )}
            <h1 className="font-display text-section font-semibold leading-heading tracking-tight text-pretty">
              {product.name}
            </h1>
            {product.combo && (
              <p className="text-[15px] text-ink">
                Incluye {product.combo.caseName} del color que elijas + {product.combo.glassName} para tu modelo.
              </p>
            )}
          </div>

          {modelOptions.length > 0 && (
            <ProductModelPicker
              models={allModels.length > 0 ? allModels : modelOptions}
              availableIds={new Set(modelOptions.map((m) => m.id))}
              note={modelNote}
              value={modelId}
              onChange={handleModelChange}
            />
          )}

          {swatches ? (
            <fieldset>
              <legend className="mb-1 block font-medium">
                Color{selectedColor && <span className="font-normal text-graphite"> — {selectedColor.name}</span>}
              </legend>
              {/* Radios nativos: Tab entra al grupo y las flechas cambian de
                color. Solo los colores con stock para el modelo elegido.
                flex-wrap: varias líneas en el celular, sin scroll horizontal. */}
              <div role="radiogroup" aria-label="Color" className="-ml-1.5 flex flex-wrap">
                {colors
                  .filter((c) => available.has(c.id))
                  .map((c) => (
                    <label
                      key={c.id}
                      title={c.name}
                      className="relative flex size-11 cursor-pointer items-center justify-center"
                    >
                      <input
                        type="radio"
                        name={`color-${product.id}`}
                        value={c.slug}
                        checked={c.id === colorId}
                        onChange={() => handleColorChange(c.id)}
                        // Tocar el que ya está elegido no dispara onChange: igual muestra su foto.
                        onClick={() => setPicked(true)}
                        aria-label={c.name}
                        className="peer sr-only"
                      />
                      <span
                        aria-hidden="true"
                        style={{ backgroundColor: c.hex }}
                        className="block size-8 rounded-full border border-ink/25 ring-ink ring-offset-2 ring-offset-paper transition-shadow duration-200 peer-checked:ring-2 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-4"
                      />
                    </label>
                  ))}
              </div>
            </fieldset>
          ) : motifSelect ? (
            <div>
              <label htmlFor="motivo-detalle" className="mb-2 block font-medium">
                Diseño
              </label>
              {/* Lista, no círculos: mismo estilo que "Elegí tu modelo". */}
              <select
                id="motivo-detalle"
                value={motifId ?? ""}
                onChange={(e) => handleMotifChange(e.target.value)}
                className="h-14 w-full rounded-2xl border border-graphite bg-transparent px-4 text-base font-medium"
              >
                {motifList
                  .filter((m) => availableMotifs.has(m.id))
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            </div>
          ) : (
            optionLabels.length > 0 && (
              <div>
                <span className="mb-2 block font-medium">{motifList.length === 1 ? "Diseño" : "Elegí una opción"}</span>
                <div className="flex flex-wrap gap-2">
                  {optionLabels.map((label) => {
                    const pressed = (option || optionLabels[0]) === label;
                    return (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setOption(label)}
                        aria-pressed={pressed}
                        className={`h-11 rounded-full border px-4 text-sm font-medium first-letter:uppercase transition-colors duration-200 ${
                          pressed ? "border-ink bg-ink text-paper" : "border-graphite hover:border-ink"
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {selectedVariant && needsModel && fromPrice !== null && (
            <div className="space-y-1 border-t border-rule pt-6">
              <PriceTag size="xl" price={fromPrice} listPrice={fromListPrice} from={pricesVary} />
              <p className="text-sm text-graphite">Elegí tu modelo para ver el stock.</p>
            </div>
          )}

          {selectedVariant && !needsModel && (
            <div className="space-y-1 border-t border-rule pt-6">
              <PriceTag size="xl" price={selectedVariant.price} listPrice={selectedVariant.list_price} />
              <p className="text-sm text-graphite">En stock</p>
            </div>
          )}

          {selectedVariant && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleAdd}
                disabled={needsModel || stock <= 0 || atLimit}
                className={`${STORE_BUTTON} w-full`}
              >
                {needsModel ? (
                  "Elegí tu modelo"
                ) : stock <= 0 ? (
                  "Sin stock"
                ) : justAdded ? (
                  <>
                    <Check aria-hidden="true" className="size-5" strokeWidth={2.25} />
                    ¡Agregado!
                  </>
                ) : atLimit ? (
                  "Ya tenés todo el stock en el carrito"
                ) : (
                  <>
                    <Plus aria-hidden="true" className="size-5" strokeWidth={2.25} />
                    Agregar al carrito
                  </>
                )}
              </button>
              {addedVariantId === selectedVariant.id && (
                <div role="status" className="flex items-center justify-between gap-3 text-[15px] text-ink">
                  <span>Agregado al carrito.</span>
                  <Link href="/carrito" className={`${STORE_TEXT_LINK} font-medium`}>
                    Ver carrito
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* Después del precio y no debajo del nombre (como en el diseño): una
            descripción larga empujaría el precio fuera de la pantalla. */}
          {product.description && (
            <div className="space-y-2 border-t border-rule pt-6">
              <h2 className="text-[13px] font-medium uppercase tracking-[0.08em] text-graphite">Descripción</h2>
              {/* pre-line: respeta los saltos de línea que se escriben en el panel. */}
              <p className="whitespace-pre-line text-pretty text-ink">{product.description}</p>
            </div>
          )}
        </div>
      </div>

      {/* Al pie, abajo de la descripción: lo que va con este producto, para el modelo elegido. */}
      <RelatedProducts products={related} modelId={modelId || null} />
    </div>
  );
}
