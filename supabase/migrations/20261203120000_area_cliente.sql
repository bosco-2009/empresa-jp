-- =====================================================================================
-- Portfólio BR — Área do cliente: o cliente atualiza o próprio site pelo celular
--
-- O cliente entra com a conta Google (Supabase Auth) em /painel/ e acrescenta produtos e promoções
-- no site dele. Quem grava é a Edge Function painel-site (service role):
--   * confere o login (Google, e-mail confirmado) e se o e-mail está em sites_acessos;
--   * grava o catálogo e as fotos direto no repositório do site (GitHub), que publica sozinho;
--   * registra cada mudança em sites_mudancas (histórico com "Desfazer") e avisa por e-mail.
--
-- Tabelas:
--   sites_clientes  sites que têm painel (repositório, caminhos, e-mails que recebem o aviso)
--   sites_acessos   quem entra em cada site (e-mail do Google, em minúsculas; papel cliente ou dono)
--   sites_mudancas  histórico de mudanças feitas pelo painel
--
-- RLS: o cliente nunca lê as tabelas direto (tudo passa pela Edge Function). O admin lê tudo.
-- Os e-mails de acesso NÃO ficam no repositório: cadastre pelo SQL Editor (ver supabase/README.md).
--
-- Depende de: 20261118120000_chat_ao_vivo.sql (eh_admin). Idempotente.
-- =====================================================================================

create table if not exists public.sites_clientes (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  nome         text not null check (char_length(nome) between 2 and 80),
  url          text not null check (url ~ '^https://[^\s/]+(/\S*)?$' and char_length(url) <= 200),
  repositorio  text not null check (repositorio ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$'),
  branch       text not null default 'main' check (branch ~ '^[A-Za-z0-9_./-]{1,100}$'),
  catalogo     text not null default 'dados/produtos.json' check (catalogo ~ '^[A-Za-z0-9_./-]{1,200}\.json$' and catalogo !~ '\.\.'),
  pasta_fotos  text not null default 'assets/img/produtos' check (pasta_fotos ~ '^[A-Za-z0-9_./-]{1,200}$' and pasta_fotos !~ '\.\.'),
  emails_aviso text[] not null default '{}' check (cardinality(emails_aviso) <= 5),
  ativo        boolean not null default true,
  criado_em    timestamptz not null default now()
);

comment on table public.sites_clientes is 'Sites de clientes com painel (Área do cliente). O catálogo e as fotos ficam no repositório do site.';
comment on column public.sites_clientes.emails_aviso is 'Quem recebe o e-mail a cada mudança feita pelo painel (ex.: o dono da Portfólio BR).';

create table if not exists public.sites_acessos (
  site_id   uuid not null references public.sites_clientes (id) on delete cascade,
  email     text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  papel     text not null default 'cliente' check (papel in ('cliente', 'dono')),
  criado_em timestamptz not null default now(),
  primary key (site_id, email)
);

create index if not exists sites_acessos_email_idx on public.sites_acessos (email);

create table if not exists public.sites_mudancas (
  id              uuid primary key default gen_random_uuid(),
  site_id         uuid not null references public.sites_clientes (id) on delete cascade,
  autor_email     text not null check (char_length(autor_email) <= 254),
  autor_papel     text not null check (autor_papel in ('cliente', 'dono')),
  tipo            text not null check (tipo in ('produto_novo', 'promocao', 'fim_promocao')),
  ref             text not null check (ref ~ '^[A-Za-z0-9-]{1,20}$'),
  resumo          text not null check (char_length(resumo) between 1 and 300),
  dados           jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  commit_sha      text check (commit_sha ~ '^[0-9a-f]{40}$'),
  email_enviado   boolean not null default false,
  desfeita_em     timestamptz,
  desfeita_por    text check (char_length(desfeita_por) <= 254),
  desfeita_commit text check (desfeita_commit ~ '^[0-9a-f]{40}$'),
  criado_em       timestamptz not null default now()
);

comment on table public.sites_mudancas is 'Histórico do painel do cliente. dados: produto_novo {produto, arquivos}; promocao/fim_promocao {antes, depois}.';

create index if not exists sites_mudancas_site_idx on public.sites_mudancas (site_id, criado_em desc);

-- ---------------------------------------------------------------------------
-- Permissões e RLS: só o admin lê (pelo painel /admin/ ou SQL); quem escreve é a Edge Function.
-- ---------------------------------------------------------------------------
revoke all on public.sites_clientes, public.sites_acessos, public.sites_mudancas from anon, authenticated;
grant select on public.sites_clientes, public.sites_acessos, public.sites_mudancas to authenticated;
grant all on public.sites_clientes, public.sites_acessos, public.sites_mudancas to service_role;

alter table public.sites_clientes enable row level security;
alter table public.sites_acessos enable row level security;
alter table public.sites_mudancas enable row level security;

drop policy if exists sites_clientes_admin_ler on public.sites_clientes;
create policy sites_clientes_admin_ler on public.sites_clientes
  for select to authenticated using ((select public.eh_admin()));

drop policy if exists sites_acessos_admin_ler on public.sites_acessos;
create policy sites_acessos_admin_ler on public.sites_acessos
  for select to authenticated using ((select public.eh_admin()));

drop policy if exists sites_mudancas_admin_ler on public.sites_mudancas;
create policy sites_mudancas_admin_ler on public.sites_mudancas
  for select to authenticated using ((select public.eh_admin()));

-- ---------------------------------------------------------------------------
-- RPCs da Edge Function painel-site (só service_role)
-- ---------------------------------------------------------------------------

-- Sites ativos que o e-mail pode atualizar.
create or replace function public.painel_sites(p_email text)
returns table (
  id uuid, slug text, nome text, url text, repositorio text, branch text, catalogo text,
  pasta_fotos text, emails_aviso text[], papel text
)
language sql
stable
set search_path = ''
as $$
  select s.id, s.slug, s.nome, s.url, s.repositorio, s.branch, s.catalogo, s.pasta_fotos, s.emails_aviso, a.papel
    from public.sites_acessos a
    join public.sites_clientes s on s.id = a.site_id
   where a.email = lower(trim(p_email)) and s.ativo
   order by s.nome;
$$;

-- Limite de mudanças por site (protege o repositório de um clique repetido ou de uma conta invadida).
create or replace function public.painel_pode_mudar(p_site uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select count(*) < 30
    from public.sites_mudancas m
   where m.site_id = p_site and m.criado_em > now() - interval '1 hour';
$$;

create or replace function public.painel_registrar(
  p_site uuid, p_email text, p_papel text, p_tipo text, p_ref text, p_resumo text, p_dados jsonb, p_commit text
)
returns uuid
language sql
set search_path = ''
as $$
  insert into public.sites_mudancas (site_id, autor_email, autor_papel, tipo, ref, resumo, dados, commit_sha)
  values (p_site, lower(trim(p_email)), p_papel, p_tipo, p_ref, p_resumo, coalesce(p_dados, '{}'::jsonb), p_commit)
  returning id;
$$;

create or replace function public.painel_marcar_email(p_id uuid, p_enviado boolean)
returns void
language sql
set search_path = ''
as $$
  update public.sites_mudancas set email_enviado = p_enviado where id = p_id;
$$;

-- Últimas mudanças do site (o painel mostra o histórico com "Desfazer").
create or replace function public.painel_historico(p_site uuid, p_limite integer default 30)
returns table (
  id uuid, autor_papel text, tipo text, ref text, resumo text, dados jsonb, commit_sha text,
  desfeita_em timestamptz, criado_em timestamptz
)
language sql
stable
set search_path = ''
as $$
  select m.id, m.autor_papel, m.tipo, m.ref, m.resumo, m.dados, m.commit_sha, m.desfeita_em, m.criado_em
    from public.sites_mudancas m
   where m.site_id = p_site
   order by m.criado_em desc
   limit least(greatest(coalesce(p_limite, 30), 1), 100);
$$;

-- Uma mudança do site, para desfazer (null se não existir ou for de outro site).
create or replace function public.painel_mudanca(p_site uuid, p_id uuid)
returns table (id uuid, tipo text, ref text, resumo text, dados jsonb, desfeita_em timestamptz, criado_em timestamptz)
language sql
stable
set search_path = ''
as $$
  select m.id, m.tipo, m.ref, m.resumo, m.dados, m.desfeita_em, m.criado_em
    from public.sites_mudancas m
   where m.site_id = p_site and m.id = p_id;
$$;

-- Marca como desfeita (uma vez só): devolve false se outra pessoa já desfez.
create or replace function public.painel_marcar_desfeita(p_id uuid, p_email text, p_commit text)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.sites_mudancas
     set desfeita_em = now(), desfeita_por = lower(trim(p_email)), desfeita_commit = p_commit
   where id = p_id and desfeita_em is null;
  return found;
end;
$$;

revoke all on function public.painel_sites(text) from public, anon, authenticated;
revoke all on function public.painel_pode_mudar(uuid) from public, anon, authenticated;
revoke all on function public.painel_registrar(uuid, text, text, text, text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.painel_marcar_email(uuid, boolean) from public, anon, authenticated;
revoke all on function public.painel_historico(uuid, integer) from public, anon, authenticated;
revoke all on function public.painel_mudanca(uuid, uuid) from public, anon, authenticated;
revoke all on function public.painel_marcar_desfeita(uuid, text, text) from public, anon, authenticated;

grant execute on function public.painel_sites(text) to service_role;
grant execute on function public.painel_pode_mudar(uuid) to service_role;
grant execute on function public.painel_registrar(uuid, text, text, text, text, text, jsonb, text) to service_role;
grant execute on function public.painel_marcar_email(uuid, boolean) to service_role;
grant execute on function public.painel_historico(uuid, integer) to service_role;
grant execute on function public.painel_mudanca(uuid, uuid) to service_role;
grant execute on function public.painel_marcar_desfeita(uuid, text, text) to service_role;
