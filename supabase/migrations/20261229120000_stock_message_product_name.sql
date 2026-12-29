-- Los avisos de falta de stock (tienda y venta en el panel) nombran el producto
-- en vez del SKU: "COMBO Funda + Funda Cargador (iPhone 18 Pro Max, Cereza)".
-- create_web_order (de 20261222120000) y create_sale (de 20261020120000) solo
-- cambian en ese mensaje.

create function variant_label(p_variant_id uuid)
returns text
language sql
stable
set search_path = public
as $$
  select p.name || coalesce(' (' || nullif(concat_ws(', ', m.name, nullif(btrim(v.color), '')), '') || ')', '')
  from product_variants v
  join products p on p.id = v.product_id
  left join iphone_models m on m.id = v.iphone_model_id
  where v.id = p_variant_id;
$$;

revoke execute on function variant_label(uuid) from public, anon, authenticated;
grant execute on function variant_label(uuid) to service_role;

create or replace function create_web_order(
  p_customer_name text,
  p_customer_phone text,
  p_items jsonb,
  p_coupon_code text default null
)
returns web_orders
language plpgsql
set search_path = public
as $$
declare
  v_order web_orders;
  v_line record;
  v_price numeric(12, 2);
  v_subtotal numeric(12, 2) := 0;
  v_coupon coupons;
  v_discount numeric(12, 2) := 0;
begin
  if p_customer_name is null or btrim(p_customer_name) = ''
     or p_customer_phone is null or btrim(p_customer_phone) = '' then
    raise exception 'Faltan el nombre o el WhatsApp' using errcode = 'WO400';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'El carrito está vacío' using errcode = 'WO400';
  end if;

  if p_coupon_code is not null and btrim(p_coupon_code) <> '' then
    v_coupon := valid_coupon(p_coupon_code);
    if v_coupon.code is null then
      raise exception 'El cupón no existe o ya venció' using errcode = 'WO410';
    end if;
  end if;

  drop table if exists _wo_lines;
  create temp table _wo_lines on commit drop as
  select (e ->> 'variant_id')::uuid as variant_id, sum((e ->> 'quantity')::int) as quantity,
         null::numeric(12, 2) as unit_price, null::numeric(12, 2) as list_price
  from jsonb_array_elements(p_items) as e
  group by 1;

  if exists (select 1 from _wo_lines where quantity is null or quantity <= 0) then
    raise exception 'Cantidad inválida' using errcode = 'WO400';
  end if;

  for v_line in
    select l.variant_id, l.quantity, pv.sku, pv.price, pv.stock_quantity, p.category_id,
           pv.active and p.active as available
    from _wo_lines l
    left join product_variants pv on pv.id = l.variant_id
    left join products p on p.id = pv.product_id
    order by l.variant_id
  loop
    if v_line.sku is null or not v_line.available then
      raise exception 'Uno de los productos ya no está disponible' using errcode = 'WO404';
    end if;

    perform 1 from product_variants where id = v_line.variant_id for update;

    update product_variants
    set stock_quantity = stock_quantity - v_line.quantity
    where id = v_line.variant_id and stock_quantity >= v_line.quantity;

    if not found then
      raise exception 'No alcanza el stock de % (quedan %)', variant_label(v_line.variant_id),
        (select stock_quantity from product_variants where id = v_line.variant_id)
        using errcode = 'WO409';
    end if;

    v_price := discounted_price(v_line.price, v_line.category_id);
    update _wo_lines
    set unit_price = v_price, list_price = case when v_price < v_line.price then v_line.price end
    where variant_id = v_line.variant_id;

    v_subtotal := v_subtotal + v_line.quantity * v_price;
  end loop;

  if v_coupon.code is not null and v_coupon.min_amount > 0 and v_subtotal <= v_coupon.min_amount then
    raise exception 'El cupón % vale en compras de más de $ %', v_coupon.code,
      replace(to_char(v_coupon.min_amount, 'FM999,999,999'), ',', '.')
      using errcode = 'WO411';
  end if;

  if v_coupon.code is not null then
    v_discount := round(v_subtotal * v_coupon.percent / 100);
  end if;

  insert into web_orders (customer_name, customer_phone, subtotal_amount, total_amount,
                          coupon_code, discount_percent, discount_amount)
  values (btrim(p_customer_name), btrim(p_customer_phone), v_subtotal, v_subtotal - v_discount,
          v_coupon.code, coalesce(v_coupon.percent, 0), v_discount)
  returning * into v_order;

  insert into web_order_items (order_id, variant_id, quantity, unit_price, list_price)
  select v_order.id, l.variant_id, l.quantity, l.unit_price, l.list_price
  from _wo_lines l;

  return v_order;
end;
$$;

create or replace function public.create_sale(p_payment_method text, p_channel text, p_notes text, p_discount_percent integer, p_items jsonb, p_customer_name text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_sale sales;
  v_line record;
  v_price numeric(12, 2);
  v_stock int;
  v_discount_percent int := coalesce(p_discount_percent, 0);
  v_subtotal numeric(12, 2);
  v_discount numeric(12, 2);
  v_items jsonb;
begin
  if p_payment_method is null or p_payment_method not in ('efectivo', 'transferencia') then
    raise exception 'payment_method debe ser uno de: efectivo, transferencia' using errcode = 'CS400';
  end if;

  if p_channel is not null and p_channel not in ('feria', 'whatsapp', 'web') then
    raise exception 'channel debe ser uno de: feria, whatsapp, web (o no enviarse)' using errcode = 'CS400';
  end if;

  if v_discount_percent < 0 or v_discount_percent > 100 then
    raise exception 'discount_percent debe ser un entero entre 0 y 100' using errcode = 'CS400';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene items' using errcode = 'CS400';
  end if;

  drop table if exists _sale_lines;
  create temp table _sale_lines on commit drop as
  select t.ord as line_no,
         (t.e ->> 'variant_id')::uuid as variant_id,
         (t.e ->> 'quantity')::numeric as quantity,
         (t.e ->> 'unit_price')::numeric as unit_price
  from jsonb_array_elements(p_items) with ordinality as t(e, ord);

  if exists (
    select 1 from _sale_lines
    where variant_id is null or quantity is null or quantity <= 0 or quantity <> trunc(quantity)
  ) then
    raise exception 'Cada item necesita variant_id y una cantidad entera mayor a 0' using errcode = 'CS400';
  end if;

  -- Lock por variante en orden de id (sin deadlocks entre ventas simultáneas):
  -- desde acá el precio y el stock no pueden cambiar hasta el commit.
  for v_line in
    select l.variant_id, sum(l.quantity) as quantity, pv.sku
    from _sale_lines l
    left join product_variants pv on pv.id = l.variant_id
    group by l.variant_id, pv.sku
    order by l.variant_id
  loop
    if v_line.sku is null then
      raise exception 'Alguna de las variantes de la venta no existe' using errcode = 'CS404';
    end if;

    select price, stock_quantity into v_price, v_stock
    from product_variants where id = v_line.variant_id for update;

    if exists (
      select 1 from _sale_lines
      where variant_id = v_line.variant_id and unit_price is not null and unit_price <> v_price
    ) then
      raise exception 'El precio de % cambió', v_line.sku
        using errcode = 'CS409',
              detail = json_build_object('sku', v_line.sku, 'price', v_price)::text;
    end if;

    if v_stock < v_line.quantity then
      raise exception 'No alcanza el stock de %: quedan % y se quieren vender %',
        variant_label(v_line.variant_id), v_stock, v_line.quantity
        using errcode = 'CS410';
    end if;
  end loop;

  select sum(l.quantity * pv.price) into v_subtotal
  from _sale_lines l
  join product_variants pv on pv.id = l.variant_id;

  v_discount := round(v_subtotal * v_discount_percent / 100);

  insert into sales (payment_method, channel, notes, subtotal, total_amount, discount_percent, discount_amount, customer_name)
  values (p_payment_method, p_channel, p_notes, v_subtotal, v_subtotal - v_discount, v_discount_percent, v_discount,
          nullif(btrim(coalesce(p_customer_name, '')), ''))
  returning * into v_sale;

  -- El trigger de sale_items descuenta el stock (y vuelve a validar que alcance).
  insert into sale_items (sale_id, variant_id, quantity, unit_price)
  select v_sale.id, l.variant_id, l.quantity::int, pv.price
  from _sale_lines l
  join product_variants pv on pv.id = l.variant_id
  order by l.line_no;

  select coalesce(jsonb_agg(to_jsonb(si)), '[]'::jsonb) into v_items
  from sale_items si where si.sale_id = v_sale.id;

  return to_jsonb(v_sale) || jsonb_build_object('sale_items', v_items);
end;
$function$;
