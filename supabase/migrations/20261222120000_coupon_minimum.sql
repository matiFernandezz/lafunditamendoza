-- Cupones con compra mínima. min_amount = 0 es "sin mínimo" (los cupones que ya
-- existen siguen igual); con un mínimo, el cupón solo vale si el subtotal
-- (ya con las ofertas por categoría) es MAYOR a ese monto.
-- create_web_order (de 20261126130000) lo valida y, si no llega, rechaza la
-- reserva con WO411 sin tocar el stock (la función entera se revierte).

alter table coupons
  add column min_amount numeric(12, 2) not null default 0 check (min_amount >= 0);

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
