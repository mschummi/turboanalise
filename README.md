# TurboAnálise

Ferramenta da TurboTráfego que analisa o site de um lead e gera um relatório com link para enviar.

- `site/` é a página pública (GitHub Pages)
- `api/` é o motor de análise (Cloudflare Worker, plano gratuito)
- `test/` tem os testes locais

Cada relatório fica guardado com um código aleatório (ex.: `?r=k7m2pq9x4f1`). O link não mostra o nome da TurboTráfego nem o do cliente, e abre sempre o mesmo resultado sem voltar a analisar.

## 1. Chave do Google PageSpeed (5 minutos, grátis)

1. Entrar em https://console.cloud.google.com/ e criar um projeto "TurboAnalise".
2. Ir a "APIs e serviços" > "Biblioteca", procurar **PageSpeed Insights API** e ativar.
3. Ir a "Credenciais" > "Criar credenciais" > "Chave de API". Copiar a chave.

Sem esta chave o Google bloqueia os pedidos e o relatório sai sem os dados de velocidade.

## 2. API no Cloudflare

No computador, com Node instalado:

```bash
npm install -g wrangler
wrangler login
cd api
wrangler kv namespace create REPORTS      # copiar o id devolvido para o wrangler.toml
wrangler secret put PSI_KEY               # colar a chave do passo 1
wrangler secret put ACCESS_KEY            # inventar uma palavra-passe (só tu analisas)
wrangler deploy
```

O deploy devolve um endereço do tipo `https://turboanalise-api.NOME.workers.dev`.

No `wrangler.toml`, preencher `ORIGENS = "https://mschummi.github.io"` e fazer `wrangler deploy` outra vez.

## 3. Página no GitHub Pages

1. Criar o repositório `turboanalise` no GitHub.
2. Abrir `site/index.html` e trocar `CONFIG.API` pelo endereço do Worker.
3. Enviar o conteúdo da pasta `site/` (index.html e demo.json) para a raiz do repositório.
4. Settings > Pages > Branch `main`, pasta `/ (root)` > Save.

Fica disponível em `https://analise.turbotrafego.pt/`.

Opcional: domínio próprio `analise.turbotrafego.pt`, com um registo CNAME para `mschummi.github.io` e o domínio configurado em Settings > Pages. Atualizar `ORIGENS` no Worker.

## 4. Usar

1. Abrir a página, escrever o site do lead e clicar em Analisar. Na primeira vez pede a chave de acesso, que fica guardada no browser.
2. No fim, o endereço muda para `?r=CODIGO`. Clicar em "Copiar link" e enviar ao lead.
3. O lead vê o relatório e pode exportar PDF ou falar contigo pelo WhatsApp, com uma mensagem já preenchida com o site e a nota.

Atalho: `https://analise.turbotrafego.pt/?site=clinica.pt` começa logo a análise.

Lista de relatórios criados: `https://turboanalise-api.NOME.workers.dev/api/lista?k=CHAVE`

Demonstração sem API: `https://analise.turbotrafego.pt/?r=demo`

## O que é analisado

| Categoria | Peso | Verificações |
|---|---|---|
| Rastreamento de Anúncios | 22% | Meta Pixel, GA4, Google Ads, Tag Manager |
| Conversão e Contacto | 22% | WhatsApp, telefone clicável, formulário, marcação online, chat ou IA, chamadas para ação |
| Velocidade e Mobile | 16% | Nota mobile do Google, LCP, CLS, resposta do servidor, viewport |
| SEO | 17% | Título, meta descrição, H1, alt das imagens, canónico, noindex, robots.txt, sitemap, dados estruturados, Open Graph, quantidade de texto, nota SEO do Google |
| Confiança e Legal | 8% | HTTPS, consentimento de cookies, política de privacidade, Livro de Reclamações, prova social, idioma |
| GEO (Pesquisa por IA) | 15% | Acesso dos robôs de IA no robots.txt (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, Google-Extended), llms.txt, dados estruturados (negócio, serviços, FAQ, avaliações), perguntas e respostas diretas, texto legível sem JavaScript, ligação às redes e ao Google Maps, estrutura de títulos, datas de atualização |

Tags carregadas pelo Tag Manager são confirmadas pelos pedidos de rede que o Google regista. Se esses dados faltarem, o ponto aparece como "Por confirmar" e não como falha.

## Testes locais

```bash
node test/local.mjs pagina.html https://site.pt/                        # motor sobre um HTML guardado
NODE_USE_ENV_PROXY=1 node test/worker.mjs site.pt                       # API completa com KV simulado
```
