alter table public.products
  add column if not exists search_keywords text;

alter table public.products
  add column if not exists search_tsv tsvector
    generated always as (
      setweight(to_tsvector('simple', coalesce(sku, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(model, '')), 'B') ||
      setweight(to_tsvector('english', coalesce(search_keywords, '')), 'B')
    ) stored;

create index if not exists products_search_tsv_idx
  on public.products using gin (search_tsv)
  where is_active = true;

create index if not exists products_search_keywords_trgm_idx
  on public.products using gin (search_keywords extensions.gin_trgm_ops)
  where is_active = true and search_keywords is not null;

create or replace function public.search_active_products(
  p_raw_query text default '',
  p_tsquery text default null,
  p_token_groups jsonb default '[]'::jsonb,
  p_fuzzy_query text default '',
  p_limit integer default 25
)
returns table (
  id bigint,
  sku text,
  model text,
  default_price numeric,
  default_purchase_price numeric,
  tax_free boolean,
  image_url text,
  search_keywords text,
  match_rank integer,
  match_score real
)
language plpgsql
volatile
security invoker
set search_path = public, extensions
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 25), 50));
  v_raw text := trim(coalesce(p_raw_query, ''));
  v_lower text := lower(v_raw);
  v_fuzzy text := trim(coalesce(nullif(trim(p_fuzzy_query), ''), v_raw));
  v_tsq tsquery := null;
  v_primary_count integer := 0;
  v_has_token_groups boolean := (
    p_token_groups is not null
    and jsonb_typeof(p_token_groups) = 'array'
    and jsonb_array_length(p_token_groups) > 0
  );
begin
  if v_raw = '' then
    return query
    select
      p.id,
      p.sku,
      p.model,
      p.default_price,
      p.default_purchase_price,
      p.tax_free,
      p.image_url,
      p.search_keywords,
      0 as match_rank,
      1.0::real as match_score
    from public.products p
    where p.is_active = true
    order by p.sku asc
    limit v_limit;
    return;
  end if;

  if p_tsquery is not null and trim(p_tsquery) <> '' then
    begin
      v_tsq := to_tsquery('english', trim(p_tsquery));
    exception when others then
      v_tsq := null;
    end;
  end if;

  return query
  with primary_hits as (
    select
      p.id,
      p.sku,
      p.model,
      p.default_price,
      p.default_purchase_price,
      p.tax_free,
      p.image_url,
      p.search_keywords,
      case
        when lower(p.sku) = v_lower then 0
        when lower(p.sku) like v_lower || '%' then 1
        when lower(p.model) like v_lower || '%' then 2
        when p.sku ilike '%' || v_raw || '%' then 3
        else 4
      end as match_rank,
      (
        coalesce(case when v_tsq is not null then ts_rank_cd(p.search_tsv, v_tsq) else 0 end, 0)
        + greatest(
            similarity(lower(p.sku), v_lower),
            word_similarity(lower(v_fuzzy), lower(p.model)),
            coalesce(word_similarity(lower(v_fuzzy), lower(p.search_keywords)), 0)
          )
      )::real as match_score
    from public.products p
    where p.is_active = true
      and (
        lower(p.sku) = v_lower
        or p.sku ilike '%' || v_raw || '%'
        or p.model ilike '%' || v_raw || '%'
        or (p.search_keywords is not null and p.search_keywords ilike '%' || v_raw || '%')
        or (v_tsq is not null and p.search_tsv @@ v_tsq)
        or (
          v_has_token_groups
          and (
            p.model ilike '%' || split_part(v_fuzzy, ' ', 1) || '%'
            or p.sku ilike '%' || split_part(v_fuzzy, ' ', 1) || '%'
            or (p.search_keywords is not null and p.search_keywords ilike '%' || split_part(v_fuzzy, ' ', 1) || '%')
          )
          and not exists (
            select 1
            from jsonb_array_elements(p_token_groups) as grp
            where not exists (
              select 1
              from jsonb_array_elements_text(grp) as syn
              where syn <> ''
                and (
                  p.sku ilike '%' || syn || '%'
                  or p.model ilike '%' || syn || '%'
                  or (p.search_keywords is not null and p.search_keywords ilike '%' || syn || '%')
                )
            )
          )
        )
      )
    order by match_rank asc, match_score desc, p.sku asc
    limit v_limit
  )
  select * from primary_hits;

  get diagnostics v_primary_count = row_count;

  if v_primary_count < v_limit and length(v_fuzzy) >= 3 then
    -- Transaction-local threshold so GIN trigram index accelerates fuzzy fallback
    perform set_config('pg_trgm.word_similarity_threshold', '0.38', true);
    perform set_config('pg_trgm.similarity_threshold', '0.25', true);

    return query
    select
      p.id,
      p.sku,
      p.model,
      p.default_price,
      p.default_purchase_price,
      p.tax_free,
      p.image_url,
      p.search_keywords,
      5 as match_rank,
      greatest(
        similarity(lower(p.sku), v_lower),
        word_similarity(lower(v_fuzzy), lower(p.model)),
        coalesce(word_similarity(lower(v_fuzzy), lower(p.search_keywords)), 0)
      )::real as match_score
    from public.products p
    where p.is_active = true
      and not (
        lower(p.sku) = v_lower
        or p.sku ilike '%' || v_raw || '%'
        or p.model ilike '%' || v_raw || '%'
        or (p.search_keywords is not null and p.search_keywords ilike '%' || v_raw || '%')
        or (v_tsq is not null and p.search_tsv @@ v_tsq)
        or (
          v_has_token_groups
          and (
            p.model ilike '%' || split_part(v_fuzzy, ' ', 1) || '%'
            or p.sku ilike '%' || split_part(v_fuzzy, ' ', 1) || '%'
            or (p.search_keywords is not null and p.search_keywords ilike '%' || split_part(v_fuzzy, ' ', 1) || '%')
          )
          and not exists (
            select 1
            from jsonb_array_elements(p_token_groups) as grp
            where not exists (
              select 1
              from jsonb_array_elements_text(grp) as syn
              where syn <> ''
                and (
                  p.sku ilike '%' || syn || '%'
                  or p.model ilike '%' || syn || '%'
                  or (p.search_keywords is not null and p.search_keywords ilike '%' || syn || '%')
                )
            )
          )
        )
      )
      and (
        p.model % v_fuzzy
        or p.sku % v_fuzzy
        or v_fuzzy <% p.model
        or (p.search_keywords is not null and (p.search_keywords % v_fuzzy or v_fuzzy <% p.search_keywords))
      )
    order by match_score desc, p.sku asc
    limit (v_limit - v_primary_count);
  end if;
end;
$$;

revoke all on function public.search_active_products(text, text, jsonb, text, integer) from public, anon;
grant execute on function public.search_active_products(text, text, jsonb, text, integer) to authenticated, service_role;
