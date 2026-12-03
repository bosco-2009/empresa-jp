// Edge Function: Área do cliente — o cliente atualiza o próprio site. Lógica em ../_shared/painel-site.ts
// Deploy: supabase functions deploy painel-site --no-verify-jwt (a função confere o login do Google sozinha)
// Secrets: GITHUB_TOKEN_PAINEL (obrigatório), RESEND_API_KEY e EMAIL_REMETENTE (aviso por e-mail). Ver supabase/README.md.
import { criarHandlerPainelSite, lerAmbientePainel } from '../_shared/painel-site.ts';

Deno.serve(criarHandlerPainelSite(lerAmbientePainel((nome) => Deno.env.get(nome))));
