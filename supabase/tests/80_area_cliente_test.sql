-- Testes da migration da Área do cliente (rodar depois de 00_stubs, das migrations e dos testes anteriores).
\set ON_ERROR_STOP on
\set QUIET on
\o /dev/null

create or replace function pg_temp.esperar_erro(p_sql text, p_msg text) returns void language plpgsql as $$
declare
  v_erro text;
begin
  begin
    execute p_sql;
  exception when others then
    v_erro := sqlerrm;
  end;
  if v_erro is null then
    raise exception 'FALHOU: esperava erro "%" em: %', p_msg, p_sql;
  elsif v_erro not like '%' || p_msg || '%' then
    raise exception 'FALHOU: erro inesperado "%" (esperava "%") em: %', v_erro, p_msg, p_sql;
  end if;
end $$;
grant execute on function pg_temp.esperar_erro(text, text) to anon, authenticated, service_role;

-- Dois sites: a loja (cliente + dono) e outro site, de outra cliente
insert into public.sites_clientes (slug, nome, url, repositorio, emails_aviso)
values ('loja', 'Loja da Ana', 'https://loja.exemplo', 'dono/loja', array['dono@exemplo.com']),
       ('outro', 'Outro Site', 'https://outro.exemplo', 'dono/outro', '{}');
insert into public.sites_acessos (site_id, email, papel)
select id, 'ana@gmail.com', 'cliente' from public.sites_clientes where slug = 'loja'
union all select id, 'dono@exemplo.com', 'dono' from public.sites_clientes where slug = 'loja'
union all select id, 'bia@gmail.com', 'cliente' from public.sites_clientes where slug = 'outro';
select id as loja from public.sites_clientes where slug = 'loja' \gset
select id as outro from public.sites_clientes where slug = 'outro' \gset

-- 1. Validações das tabelas
select pg_temp.esperar_erro($$insert into public.sites_acessos (site_id, email) select id, 'Ana@Gmail.com' from public.sites_clientes limit 1$$, 'check');
select pg_temp.esperar_erro($$insert into public.sites_acessos (site_id, email, papel) select id, 'x@y.com', 'admin' from public.sites_clientes limit 1$$, 'check');
select pg_temp.esperar_erro($$insert into public.sites_clientes (slug, nome, url, repositorio) values ('x1', 'Site', 'http://inseguro.com', 'a/b')$$, 'check');
select pg_temp.esperar_erro($$insert into public.sites_clientes (slug, nome, url, repositorio, catalogo) values ('x2', 'Site', 'https://a.com', 'a/b', '../segredo.json')$$, 'check');
select pg_temp.esperar_erro($$insert into public.sites_clientes (slug, nome, url, repositorio) values ('x3', 'Site', 'https://a.com', 'a/b; rm')$$, 'check');
\echo ok 1 validacoes: email em minusculas, papel, url https, caminho sem .. e repositorio owner/nome

-- 2. anon e usuários comuns não leem nada; RPCs só para a service role
set role anon;
select pg_temp.esperar_erro('select * from public.sites_clientes', 'permission denied');
select pg_temp.esperar_erro('select * from public.sites_acessos', 'permission denied');
select pg_temp.esperar_erro($$select * from public.painel_sites('ana@gmail.com')$$, 'permission denied');
reset role;
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-0000000000c1';
do $$ begin
  if (select count(*) from public.sites_clientes) <> 0 then raise exception 'FALHOU: cliente lê sites direto'; end if;
  if (select count(*) from public.sites_acessos) <> 0 then raise exception 'FALHOU: cliente lê acessos direto'; end if;
  if (select count(*) from public.sites_mudancas) <> 0 then raise exception 'FALHOU: cliente lê mudanças direto'; end if;
end $$;
select pg_temp.esperar_erro($$select * from public.painel_sites('ana@gmail.com')$$, 'permission denied');
select pg_temp.esperar_erro($$select public.painel_registrar(null, 'a', 'cliente', 'promocao', 'X-1', 'x', '{}', null)$$, 'permission denied');
select pg_temp.esperar_erro($$insert into public.sites_mudancas (site_id, autor_email, autor_papel, tipo, ref, resumo) select id, 'a', 'cliente', 'promocao', 'X', 'x' from public.sites_clientes$$, 'permission denied');
reset role;
\echo ok 2 anon e cliente sem acesso direto; RPCs so para a service role

-- 3. painel_sites: só os sites do e-mail (sem diferença de maiúsculas/espaços), só ativos
set role service_role;
do $$ begin
  if (select count(*) from public.painel_sites('  ANA@gmail.com ')) <> 1 then raise exception 'FALHOU: ana deveria ver 1 site'; end if;
  if (select slug from public.painel_sites('ana@gmail.com')) <> 'loja' then raise exception 'FALHOU: ana vê o site errado'; end if;
  if (select papel from public.painel_sites('dono@exemplo.com')) <> 'dono' then raise exception 'FALHOU: papel do dono'; end if;
  if (select count(*) from public.painel_sites('intruso@gmail.com')) <> 0 then raise exception 'FALHOU: intruso vê site'; end if;
end $$;
reset role;
update public.sites_clientes set ativo = false where slug = 'outro';
set role service_role;
do $$ begin
  if (select count(*) from public.painel_sites('bia@gmail.com')) <> 0 then raise exception 'FALHOU: site inativo aparece'; end if;
end $$;
reset role;
\echo ok 3 painel_sites filtra por email e por site ativo

-- 4. Registrar, histórico, desfazer uma vez só, mudança de outro site
set role service_role;
select public.painel_registrar(:'loja', 'Ana@Gmail.com', 'cliente', 'produto_novo', 'BM-26', 'Novo produto BM-26: Biquíni',
  '{"produto": {"ref": "BM-26"}}', repeat('a', 40)) as m1 \gset
select public.painel_registrar(:'loja', 'ana@gmail.com', 'cliente', 'promocao', 'BM-04', 'Promoção BM-04', '{"antes": null, "depois": 59.9}', repeat('b', 40)) as m2 \gset
select public.painel_marcar_email(:'m1', true);
do $$
declare
  h record;
begin
  select * into h from public.painel_historico((select id from public.sites_clientes where slug = 'loja'), 10) limit 1;
  if h.tipo <> 'promocao' then raise exception 'FALHOU: histórico fora de ordem (%)', h.tipo; end if;
  if (select count(*) from public.painel_historico((select id from public.sites_clientes where slug = 'loja'), 1)) <> 1 then
    raise exception 'FALHOU: limite do histórico'; end if;
  if (select autor_email from public.sites_mudancas where ref = 'BM-26') <> 'ana@gmail.com' then raise exception 'FALHOU: e-mail normalizado'; end if;
  if not (select email_enviado from public.sites_mudancas where ref = 'BM-26') then raise exception 'FALHOU: marcar e-mail'; end if;
end $$;
select count(*) as de_outro from public.painel_mudanca(:'outro', :'m1') \gset
select (:de_outro = 0) as ok4a \gset
\if :ok4a
\else
  \echo FALHOU 4: mudanca de outro site
  select 1/0;
\endif
select public.painel_marcar_desfeita(:'m1', 'dono@exemplo.com', repeat('c', 40)) as primeira \gset
select public.painel_marcar_desfeita(:'m1', 'ana@gmail.com', repeat('d', 40)) as segunda \gset
select (:'primeira' = 't' and :'segunda' = 'f') as ok4b \gset
\if :ok4b
\else
  \echo FALHOU 4: desfazer duas vezes
  select 1/0;
\endif
select pg_temp.esperar_erro(format($$select public.painel_registrar(%L, 'a@b.com', 'cliente', 'apagar_tudo', 'BM-1', 'x', '{}', null)$$, :'loja'), 'check');
select pg_temp.esperar_erro(format($$select public.painel_registrar(%L, 'a@b.com', 'cliente', 'promocao', 'BM-1', 'x', '{}', 'naoehsha')$$, :'loja'), 'check');
reset role;
\echo ok 4 registrar, historico em ordem, desfazer uma vez so e so do proprio site

-- 5. Limite de 30 mudanças por hora por site
set role service_role;
select public.painel_pode_mudar(:'loja') as antes \gset
select public.painel_registrar(:'loja', 'ana@gmail.com', 'cliente', 'promocao', 'BM-04', 'Promoção', '{}', null) from generate_series(1, 28);
select public.painel_pode_mudar(:'loja') as depois \gset
select public.painel_pode_mudar(:'outro') as outro_ok \gset
select (:'antes' = 't' and :'depois' = 'f' and :'outro_ok' = 't') as ok5 \gset
\if :ok5
\else
  \echo FALHOU 5: limite por hora
  select 1/0;
\endif
reset role;
\echo ok 5 limite de 30 mudancas por hora, por site

-- 6. Admin lê tudo; RLS ligado; funções com search_path vazio e sem execute para public
-- admin cadastrado no 10_chat_test.sql
set role authenticated;
set request.jwt.claim.sub = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$ begin
  if (select count(*) from public.sites_clientes) <> 2 then raise exception 'FALHOU: admin não vê os sites'; end if;
  if (select count(*) from public.sites_mudancas) < 30 then raise exception 'FALHOU: admin não vê as mudanças'; end if;
end $$;
select pg_temp.esperar_erro($$update public.sites_clientes set ativo = true$$, 'permission denied');
reset role;
do $$
declare
  f text;
begin
  foreach f in array array['painel_sites', 'painel_pode_mudar', 'painel_registrar', 'painel_marcar_email',
                           'painel_historico', 'painel_mudanca', 'painel_marcar_desfeita'] loop
    if not exists (select 1 from pg_proc p where p.proname = f and p.proconfig @> array['search_path=""']) then
      raise exception 'FALHOU: % sem search_path vazio', f; end if;
    if exists (select 1 from pg_proc p where p.proname = f and p.prosecdef) then
      raise exception 'FALHOU: % não precisa de security definer', f; end if;
    if has_function_privilege('authenticated', (select p.oid from pg_proc p where p.proname = f), 'execute') then
      raise exception 'FALHOU: % com execute para authenticated', f; end if;
  end loop;
  if exists (select 1 from pg_tables where schemaname = 'public' and not rowsecurity) then
    raise exception 'FALHOU: tabela sem RLS'; end if;
end $$;
\echo ok 6 admin le tudo e nao altera; RLS em todas as tabelas; funcoes so para a service role
\echo TODOS OS TESTES DA AREA DO CLIENTE PASSARAM
