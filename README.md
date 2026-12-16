# AFRICA/CODER (`Africa/Claw`)

Interface web mobile-first estilo Claude com intro animada typewriter `AFRICA/CODER`, streaming SSE, anexos multimodais (fotos, PDFs, código), gerenciador de Skills & Plugins e integração automática com provedores gratuitos (Google Gemini, Groq, OpenRouter e servidor local `llama.cpp`).

## Estrutura
- `public_html/index.html` — Interface completa (`Africa/Claw` / `AFRICA/CODER`).
- `public_html/coder/index.html` — App principal com **vibe coding + preview ao vivo**.
- `public_html/coder/vibe.php` — Backend do vibe coding (projetos, publicação, commit/push).
- `public_html/sites/_shared/africa-ui.css` — Design system silencioso (base 21st.dev/shadcn).
- `public_html/api.php` — Proxy PHP com streaming SSE e roteamento multi-provedor.
- `scripts/n3on` — CLI e servidor local `llama.cpp` otimizado para CPU.
- `systemd/` — Unidades `llama-server.service` e `n3on-tunnel.service`.
- `deploy/deploy_agenciaafrica.py` — Deploy automatizado (FTPS ou DirectAdmin).

## Vibe coding + Preview ao vivo
1. Clique em **⧉ Preview** (ou escolha o chip **✦ Vibe app**) e descreva o site/app/SaaS.
2. O agente responde com arquivos completos no formato ```` ```html file="index.html" ````.
3. O preview renderiza na hora (HTML/CSS/JS puro, assets locais inline, device desktop/tablet/celular).
4. Ao final de cada alteração o app **publica automaticamente**: grava em `public_html/sites/<slug>/`,
   faz `git commit`, `git push` e deixa o site no ar em `https://agenciaafrica.com.br/stream/sites/<slug>/`.
5. O design system Africa UI (componentes inspirados no 21st.dev) é injetado sem perguntar nada ao usuário.

## Perfis de agente
Usuários comuns não veem a lista de modelos. Escolhem apenas o perfil:

| Perfil | Comportamento |
| --- | --- |
| Africa/Claw · CODER | Persona `/build`, foco em código completo |
| Africa/Claw · Operador | Persona padrão de operador sênior |
| Irrestrito | Resposta direta, sem moralismo, temperatura alta |
| Rápido | Modelo leve para respostas curtas |
| Pesquisa | Persona `/research` |

Somente o admin (`role = admin`) vê o seletor de modelos, o painel **⚙ API** e a detecção de modelos.

Configuração opcional em `public_html/config.local.php`:
```php
define('VIBE_GITHUB_TOKEN', 'ghp_...');   // push via git local ou GitHub API
define('VIBE_GITHUB_REPO', 'reactflowbrasil-star/africa-coder');
define('VIBE_GITHUB_BRANCH', 'main');
define('VIBE_21ST_API_KEY', '...');       // importar componentes do registry 21st.dev
```
Sem token o site continua sendo publicado; o commit/push é reportado como indisponível.


## Deploy
```bash
export AGENCIA_FTP_HOST=sobek.acquahost.com.br
export AGENCIA_FTP_USER=agencrxb
export AGENCIA_FTP_PASS='***'          # nunca commitar
python3 deploy/deploy_agenciaafrica.py --dry-run   # confere a lista
python3 deploy/deploy_agenciaafrica.py             # envia via FTPS
```
Sem variáveis de ambiente o script usa o vault DirectAdmin (`~/.gemini/vault/credentials.json`).

Depois do primeiro deploy, cada publicação feita pelo app já atualiza o servidor sozinha
(grava em `sites/<slug>/` e faz commit/push com `VIBE_GITHUB_TOKEN` configurado no servidor).
