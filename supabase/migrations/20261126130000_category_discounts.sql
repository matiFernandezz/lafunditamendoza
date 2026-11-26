-- Descuento por categoría (p. ej. Black Friday: 15% en fundas de diseño). Se
-- prende desde el panel › Tienda › Descuentos, con porcentaje, texto del cartel
-- y, si se quiere, fecha de fin. Los precios guardados no se tocan: el precio
-- rebajado se calcula en el momento. Vale para la tienda web (reservas); las
-- ventas del mostrador siguen al precio de lista.

alter table categories
  add column discount_percent int not null default 0 check (discount_percent between 0 and 90),
  add column discount_active boolean not null default false,
  add column discount_ends_at timestamptz,
  add column discount_label text check (char_length(discount_label) <= 30);

-- El precio de lista de lo que se cobró rebajado (null = sin rebaja).
alter table web_order_items add column list_price numeric(12, 2);
alter table sale_items add column list_price numeric(12, 2);

-- Precio vigente de una variante de esa categoría. Mismo redondeo que la
-- tienda (lib/discounts.ts): al peso más cercano.
create function discounted_price(p_price numeric, p_category_id uuid)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce((
    select round(p_price * (100 - c.discount_percent) / 100)
    from categories c
    where c.id = p_category_id
      and c.discount_active
      and c.discount_percent > 0
      and (c.discount_ends_at is null or now() < c.discount_ends_at)
  ), p_price);
$$;

revoke execute on function discounted_price(numeric, uuid) from public, anon, authenticated;
grant execute on function discounted_price(numeric, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- create_web_order (de 20261028130000), ahora con el precio rebajado. Un cupón
-- se aplica sobre el subtotal ya rebajado.
-- ---------------------------------------------------------------------------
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
      raise exception 'No alcanza el stock de % (quedan %)', v_line.sku,
        (select stock_quantity from product_variants where id = v_line.variant_id)
        using errcode = 'WO409';
    end if;

    v_price := discounted_price(v_line.price, v_line.category_id);
    update _wo_lines
    set unit_price = v_price, list_price = case when v_price < v_line.price then v_line.price end
    where variant_id = v_line.variant_id;

    v_subtotal := v_subtotal + v_line.quantity * v_price;
  end loop;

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

-- ---------------------------------------------------------------------------
-- mark_web_order_paid (de 20261028130000): la venta conserva el precio de lista.
-- ---------------------------------------------------------------------------
create or replace function mark_web_order_paid(p_order_id uuid)
returns web_orders
language plpgsql
set search_path = public
as $$
declare
  v_order web_orders;
  v_sale_id uuid;
begin
  select * into v_order from web_orders where id = p_order_id for update;

  if not found then
    raise exception 'No existe la reserva %', p_order_id using errcode = 'WO404';
  end if;

  if v_order.status <> 'pendiente' then
    raise exception 'La reserva % ya está %', v_order.code, v_order.status using errcode = 'WO409';
  end if;

  insert into sales (payment_method, channel, notes, subtotal, total_amount, discount_percent, discount_amount, customer_name)
  values ('transferencia', 'web',
          'Venta web ' || v_order.code || ' · ' || v_order.customer_name || ' · ' || v_order.customer_phone
            || coalesce(' · cupón ' || v_order.coupon_code, ''),
          v_order.subtotal_amount, v_order.total_amount, v_order.discount_percent, v_order.discount_amount,
          v_order.customer_name)
  returning id into v_sale_id;

  update product_variants pv
  set stock_quantity = pv.stock_quantity + i.quantity
  from (
    select variant_id, sum(quantity) as quantity
    from web_order_items where order_id = p_order_id group by variant_id
  ) as i
  where pv.id = i.variant_id;

  insert into sale_items (sale_id, variant_id, quantity, unit_price, list_price)
  select v_sale_id, variant_id, quantity, unit_price, list_price
  from web_order_items where order_id = p_order_id;

  update web_orders
  set status = 'pagada', paid_at = now(), sale_id = v_sale_id
  where id = p_order_id
  returning * into v_order;

  return v_order;
end;
$$;
