-- Combos funda + vidrio (p. ej. Silicone case + vidrio templado). Es un combo
-- sin stock propio (20261025160000_bundles.sql) que se arma solo: una variante
-- por cada modelo y color donde hay funda y vidrio, con un precio para los
-- modelos hasta el iPhone 16 y otro desde el 17. El cliente elige modelo y
-- color; el vidrio es el de ese modelo. Las fotos por color son las de la
-- funda (las toma la tienda de combo_case_id).

alter table products
  add column combo_case_id uuid references products (id) on delete set null,
  add column combo_glass_id uuid references products (id) on delete set null;

-- ---------------------------------------------------------------------------
-- save_case_glass_combo: crea el combo (p_product_id null) o lo actualiza:
-- nombre, descripción, partes y precios, y le suma los modelos y colores
-- nuevos de la funda. Devuelve el id y cuántas variantes quedaron.
-- ---------------------------------------------------------------------------
create function save_case_glass_combo(
  p_product_id uuid,
  p_name text,
  p_description text,
  p_case_id uuid,
  p_glass_id uuid,
  p_price_base numeric,
  p_price_new numeric
)
returns jsonb
language plpgsql
set search_path = public, extensions
as $$
declare
  v_id uuid := p_product_id;
  v_category uuid;
  v_row record;
  v_ids uuid[] := '{}';
  v_variant record;
  v_created int := 0;
begin
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Poné un nombre para el combo' using errcode = 'CC400';
  end if;
  if p_price_base is null or p_price_base <= 0 or p_price_new is null or p_price_new <= 0 then
    raise exception 'Los dos precios tienen que ser mayores a 0' using errcode = 'CC400';
  end if;
  if p_case_id is null or p_glass_id is null or p_case_id = p_glass_id
     or (select count(*) from products
         where id in (p_case_id, p_glass_id) and archived_at is null and combo_case_id is null
           and not exists (select 1 from bundle_specs s where s.bundle_product_id = products.id)) <> 2 then
    raise exception 'Elegí una funda y un vidrio (que no sean combos)' using errcode = 'CC400';
  end if;
  if not exists (
    select 1
    from product_variants c
    join product_variants g on g.product_id = p_glass_id and g.active and g.iphone_model_id = c.iphone_model_id
    where c.product_id = p_case_id and c.active and c.color_id is not null
  ) then
    raise exception 'No hay ningún modelo con funda (por color) y vidrio a la vez' using errcode = 'CC400';
  end if;

  if v_id is null then
    select id into v_category from categories where slug = 'combos';
    if v_category is null then
      raise exception 'Falta la categoría Combos' using errcode = 'CC404';
    end if;
    if exists (select 1 from products where lower(btrim(name)) = lower(btrim(p_name)) and archived_at is null) then
      raise exception 'Ya existe un producto con ese nombre' using errcode = 'CC400';
    end if;
    insert into products (category_id, name, description)
    values (v_category, btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''))
    returning id into v_id;
  else
    perform 1 from products where id = v_id and archived_at is null and combo_case_id is not null for update;
    if not found then
      raise exception 'No existe ese combo' using errcode = 'CC404';
    end if;
    update products
    set name = btrim(p_name), description = nullif(btrim(coalesce(p_description, '')), '')
    where id = v_id;
  end if;

  -- Un combo no comparte stock entre modelos: su stock sale de las partes.
  update products
  set combo_case_id = p_case_id, combo_glass_id = p_glass_id, stock_groups_custom = true
  where id = v_id;
  delete from product_stock_links where product_id = v_id;

  -- Cada color del combo = ese color de la funda; el vidrio es igual para todos.
  delete from bundle_specs where bundle_product_id = v_id;
  insert into bundle_specs (bundle_product_id, bundle_color_id, component_product_id, component_color_id, sort_order)
  select v_id, color_id, p_case_id, color_id, 1
  from product_variants
  where product_id = p_case_id and active and color_id is not null
  group by color_id;
  insert into bundle_specs (bundle_product_id, component_product_id, sort_order)
  values (v_id, p_glass_id, 2);

  -- Mientras se cargan las variantes, las sincronizaciones no corren: se arma
  -- todo una sola vez al final.
  perform set_config('lafundita.bundle_recompute', 'on', true);
  perform set_config('lafundita.skip_stock_sync', 'on', true);

  for v_row in
    select c.iphone_model_id as model_id, c.color_id, co.name as color,
           case when coalesce(substring(m.name from 'iPhone ([0-9]+)')::int, 0) >= 17
                then p_price_new else p_price_base end as price,
           max(c.cost_price) + max(g.cost_price) as cost
    from product_variants c
    join product_variants g on g.product_id = p_glass_id and g.active and g.iphone_model_id = c.iphone_model_id
    join iphone_models m on m.id = c.iphone_model_id
    join colors co on co.id = c.color_id
    where c.product_id = p_case_id and c.active
    group by c.iphone_model_id, c.color_id, co.name, m.name, m.sort_order
    order by m.sort_order, co.name
  loop
    update product_variants
    set price = v_row.price, cost_price = v_row.cost
    where product_id = v_id and active and iphone_model_id = v_row.model_id and color_id = v_row.color_id;
    if not found then
      perform insert_shared_variant(v_id, v_row.model_id, v_row.color_id, null, v_row.color,
                                    v_row.price, v_row.cost, 0);
      v_created := v_created + 1;
    end if;
  end loop;

  perform set_config('lafundita.bundle_recompute', 'off', true);
  perform set_config('lafundita.skip_stock_sync', 'off', true);

  for v_variant in select id from product_variants where product_id = v_id and active loop
    perform map_bundle_variant(v_variant.id);
    v_ids := v_ids || v_variant.id;
  end loop;
  perform recompute_bundles(v_ids);

  return jsonb_build_object(
    'id', v_id,
    'created', v_created,
    'variants', coalesce(array_length(v_ids, 1), 0),
    'in_stock', (select count(*) from product_variants where product_id = v_id and active and stock_quantity > 0)
  );
end;
$$;

revoke execute on function save_case_glass_combo(uuid, text, text, uuid, uuid, numeric, numeric) from public, anon, authenticated;
grant execute on function save_case_glass_combo(uuid, text, text, uuid, uuid, numeric, numeric) to service_role;

-- ---------------------------------------------------------------------------
-- admin_dashboard (de 20261021120000): los combos no cuentan como mercadería
-- propia (sus unidades ya están en las partes).
-- ---------------------------------------------------------------------------
create or replace function admin_dashboard(
  p_from timestamptz,
  p_to timestamptz,
  p_prev_from timestamptz,
  p_prev_to timestamptz,
  p_tz text default 'America/Argentina/Buenos_Aires'
)
returns json
language sql
stable
set search_path = public
as $$
  with period_sales as (
    select s.id, s.sale_date, s.total_amount,
           coalesce((select sum(si.quantity * si.unit_cost) from sale_items si where si.sale_id = s.id), 0) as cost
    from sales s
    where s.status = 'completada' and s.sale_date >= p_from and s.sale_date < p_to
  ),
  step as (
    select case when p_to - p_from <= interval '25 hours' then 'hour' else 'day' end as unit
  ),
  buckets as (
    select b
    from step,
         generate_series(
           date_trunc(step.unit, p_from at time zone p_tz),
           (p_to at time zone p_tz) - interval '1 second',
           ('1 ' || step.unit)::interval
         ) as b
  ),
  product_stock as (
    select p.id, p.name,
           sum(pv.stock_quantity)::int as stock,
           count(*)::int as variants,
           count(*) filter (where pv.stock_quantity = 0)::int as empty_variants
    from products p
    join product_variants pv on pv.product_id = p.id and pv.active
    where p.active
      and not exists (select 1 from bundle_components bc where bc.bundle_variant_id = pv.id)
    group by p.id, p.name
  ),
  stock_alerts as (
    select id, name, stock, variants, empty_variants,
           case when stock = 0 then 'sin_stock' when stock <= 3 then 'poco_stock' else 'modelos' end as kind
    from product_stock
    where stock <= 3 or empty_variants > 0
  )
  select json_build_object(
    'sales', json_build_object(
      'total_amount', coalesce((select sum(total_amount) from period_sales), 0),
      'sales_count', (select count(*) from period_sales),
      'gross_profit', coalesce((select sum(total_amount - cost) from period_sales), 0),
      'prev_total_amount', coalesce((
        select sum(total_amount) from sales
        where status = 'completada' and sale_date >= p_prev_from and sale_date < p_prev_to
      ), 0)
    ),
    'series', json_build_object(
      'unit', (select unit from step),
      'points', coalesce((
        select json_agg(json_build_object(
                 'bucket', to_char(b.b, 'YYYY-MM-DD"T"HH24:MI'),
                 'total_amount', coalesce(agg.total, 0),
                 'sales_count', coalesce(agg.cnt, 0)
               ) order by b.b)
        from buckets b
        left join (
          select date_trunc((select unit from step), ps.sale_date at time zone p_tz) as b,
                 sum(ps.total_amount) as total, count(*) as cnt
          from period_sales ps
          group by 1
        ) as agg on agg.b = b.b
      ), '[]'::json)
    ),
    'cash', (
      select json_build_object(
        'efectivo', coalesce(sum(total_amount) filter (where payment_method = 'efectivo'), 0),
        'transferencia', coalesce(sum(total_amount) filter (where payment_method = 'transferencia'), 0),
        'purchases', (
          select coalesce(sum(total_amount + shipping_cost), 0) from purchases where status <> 'armando'
        )
      )
      from sales
      where status = 'completada'
    ),
    'stock', (
      select json_build_object(
        'cost_value', coalesce(sum(pv.stock_quantity * pv.cost_price), 0),
        'retail_value', coalesce(sum(pv.stock_quantity * pv.price), 0),
        'units', coalesce(sum(pv.stock_quantity), 0),
        'without_cost', count(*) filter (where pv.cost_price = 0)
      )
      from product_variants pv
      where pv.stock_quantity > 0
        and not exists (select 1 from bundle_components bc where bc.bundle_variant_id = pv.id)
    ),
    'alerts', json_build_object(
      'out_of_stock', (select count(*) from stock_alerts where kind = 'sin_stock'),
      'low_stock', (select count(*) from stock_alerts where kind = 'poco_stock'),
      'missing_models', (select count(*) from stock_alerts where kind = 'modelos'),
      'products', coalesce((
        select json_agg(a order by a.kind desc, a.stock, a.name)
        from (select * from stock_alerts order by kind desc, stock, name limit 50) as a
      ), '[]'::json),
      'web_pending', (select count(*) from web_orders where status = 'pendiente'),
      'purchases_on_the_way', (select count(*) from purchases where status in ('pagado', 'en_camino'))
    ),
    'purchases', coalesce((
      select json_agg(pu order by pu.created_at desc)
      from (
        select pu.id, pu.number, pu.purchase_date, pu.created_at, pu.total_amount, pu.shipping_cost,
               pu.status, pu.received_at,
               s.name as supplier_name,
               (select coalesce(sum(quantity), 0) from purchase_items where purchase_id = pu.id)::int as units
        from purchases pu
        join suppliers s on s.id = pu.supplier_id
        order by pu.created_at desc
        limit 6
      ) as pu
    ), '[]'::json)
  );
$$;
