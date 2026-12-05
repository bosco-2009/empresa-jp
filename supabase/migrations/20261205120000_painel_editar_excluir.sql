-- Área do cliente: o painel também edita e exclui produtos (as duas mudanças ficam no histórico e podem ser desfeitas).
-- Só amplia os tipos aceitos em sites_mudancas.tipo; nada mais muda (RLS e funções iguais).
alter table public.sites_mudancas drop constraint if exists sites_mudancas_tipo_check;
alter table public.sites_mudancas add constraint sites_mudancas_tipo_check
  check (tipo in ('produto_novo', 'promocao', 'fim_promocao', 'produto_editado', 'produto_excluido'));
