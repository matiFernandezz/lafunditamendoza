-- Cupón NAVIDADLF: 15% en compras de más de $ 10.000, desde que se aplica esta
-- migración hasta las 23:59 del 26/12/2026 (hora de Argentina, UTC-3).
insert into coupons (code, percent, min_amount, starts_at, expires_at)
values ('NAVIDADLF', 15, 10000, now(), timestamptz '2026-12-26 23:59:00-03');
