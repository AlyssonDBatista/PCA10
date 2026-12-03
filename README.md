# Simulado PCA-10

Simulado não oficial da certificação PCA-10 da ABAC: 50 questões sorteadas a cada tentativa, 120 minutos, nota ponderada por módulo (aprovação com 70% e nenhum módulo zerado), gabarito comentado e treino dos erros.

Site: https://alyssondbatista.github.io/PCA10/ (GitHub Pages)

Também publicado em https://simuladopca10.alyssondbatista.workers.dev/ (Cloudflare Workers)

## Estrutura

- `docs/index.html`: o site inteiro (HTML, CSS, JavaScript e o banco de questões no array `Q`).
- `src/worker.js`: API do login opcional com Google (`/api/*`), que sincroniza histórico e erros num banco D1.
- `wrangler.jsonc`: configuração do Cloudflare Worker que serve a pasta `docs/` e a API.

## Publicação

Cada commit no branch `main` publica o site em dois lugares:

- GitHub Pages, a partir da pasta `docs/` (Settings → Pages → Deploy from a branch → `main` / `/docs`).
- Cloudflare Workers Builds (`npx wrangler deploy`), que serve a mesma pasta `docs/` com os cabeçalhos de `docs/_headers`.

## Login com Google (opcional)

Sem login, tudo fica só no navegador, como sempre. Quem entra com Google tem o histórico e a lista de erros salvos na conta, para continuar em outro aparelho. A prova em andamento continua só no aparelho.

- Nenhum segredo fica no repositório. O Client ID do Google é público por natureza e a sessão é um token aleatório, do qual o banco guarda só o hash.
- O servidor não guarda e-mail, nome nem foto: a pessoa é identificada pelo SHA-256 do identificador que o Google devolve.
- "Apagar meu histórico", com login, apaga também tudo o que está na conta.
- A versão do GitHub Pages usa a mesma API no Worker.

Para ligar o login:

1. No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), crie um "ID do cliente OAuth" do tipo "Aplicativo da Web", com as origens JavaScript autorizadas `https://alyssondbatista.github.io` e `https://simuladopca10.alyssondbatista.workers.dev` (não precisa de URI de redirecionamento). Na tela de consentimento, só os escopos básicos (`openid`, `email`, `profile`).
2. Coloque o Client ID (termina em `.apps.googleusercontent.com`) em dois lugares: `GCID` em `docs/index.html` e `GOOGLE_CLIENT_ID` em `wrangler.jsonc`.
3. Faça o commit no `main`. No primeiro deploy, o wrangler cria o banco D1 `simuladopca10`, e o Worker cria as tabelas sozinho.

Com o Client ID vazio, o botão não aparece e a API responde 503.

## Formato das questões

Cada item do array `Q` é `[módulo, enunciado, [correta, errada, errada, errada], explicação, fonte]`, com módulo de 0 a 3:

0. Objetivos e Legislação
1. Funcionamento e Processos
2. Cálculos Financeiros
3. Ética e Melhores Práticas

A tela embaralha as alternativas. O id de cada questão é calculado a partir do enunciado, então mudar o enunciado faz a questão sair da lista de erros salva no navegador dos alunos.

## Revisão mensal

Uma tarefa agendada confere todo mês o edital e as normas (Lei 11.795/2008, Res. BCB 285/2023, Circular BCB 3.978/2020, Lei 9.613/1998, CDC, LGPD e regras do FGTS) e só altera o conteúdo quando há mudança real.
