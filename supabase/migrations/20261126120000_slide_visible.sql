-- Carrusel: una foto se puede ocultar desde el panel sin quitarla (por ejemplo,
-- una imagen que todavía se está armando). La tienda solo muestra las visibles.
alter table home_slides add column visible boolean not null default true;
