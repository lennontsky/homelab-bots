# homelab-bot

<p><a href="#" title="Português (Brasil)"><img src="../../assets/flags/br.svg" alt="Português (Brasil)" width="24" /></a> &nbsp; <a href="./README.en.md" title="English (US)"><img src="../../assets/flags/us.svg" alt="English (US)" width="24" /></a></p>

Eu fiz o `homelab-bot` para vigiar meu servidor doméstico Linux pelo Discord sem expor painéis na internet, sem gastar RAM com uma stack pesada de monitoramento e sem montar `/var/run/docker.sock` direto no bot. No mesmo processo ele também lê comprovantes financeiros 100% localmente — sem mandar nenhum PDF ou imagem para fora — antes de lançar no `finance-tracker`.

![homelab-bot](docs/images/hero-banner.svg)

### O que o bot faz

**Observabilidade no servidor (`DISCORD_CHANNEL_ALERTS`)**
- `/status` — embed único com uptime, load, temperatura da CPU, RAM/Swap, disco (`/` e `/mnt/storage`), S.M.A.R.T. (`smartd`), saúde dos containers e status do último backup.
- `/logs <container>` + botão **Ver últimos logs** nos alertas — tail somente leitura com autocomplete (ignorando containers efêmeros).
- Monitor contínuo com histerese (`alert-state.ts`, sem spam de alerta), detecção de *crash loop*, `unhealthy` e `OOMKilled`, detecção de reboot via `boot_id`, checagem de backup estilo *dead-man's switch* e ping opcional para heartbeat externo.

**Automação financeira (`#pf` / `#pj`)**
- Upload de PDF ou imagem de comprovante: arquiva no volume local, extrai valor, data e recebedor offline (`unpdf` + `tesseract` via `execFile`, sem shell), sugere a conta pendente no [`finance-tracker`](https://github.com/lennontsky/finance-tracker) e oferece botões nativos para confirmar, editar, lançar avulso ou cancelar.
- Comandos `/gasto` e `/receita`, além de lembrete diário de contas vencendo.

## Tour visual

**Painel `/status`** — métricas do host, S.M.A.R.T., containers e último backup consolidados em um único embed.

![Painel /status no Discord](docs/images/tour-status.svg)

**Alertas e logs sob demanda** — detecção de incidentes com histerese, aviso de recuperação e tail efêmero sem códigos ANSI.

![Alertas de incidente e tail de logs no Discord](docs/images/tour-alerts-logs.svg)

**Comprovantes 100% offline** — OCR local, match automático com contas pendentes e confirmação pelos botões do Discord.

![Fluxo local de OCR de comprovantes no Discord](docs/images/tour-receipt-ocr.svg)

## Como funciona

- **Stack:** Node.js 22, TypeScript 5.7 (`strict`), `discord.js` v14, Zod, `node-cron`, `unpdf`, `tesseract-ocr` e suíte Vitest.
- **Isolamento e segurança:** container Alpine non-root (`USER node`, teto `256m`, ~40 MiB em idle), zero portas publicadas no host e acesso Docker restrito via `tecnativa/docker-socket-proxy` (`POST: 0`, teto `32m`, socket `:ro`).
- **Autorização e confiabilidade:** whitelist estrita de servidor, canal e usuário validada com Zod no boot, suporte a 1 ou 2 usuários e comunicação interna pela rede Docker `homelab_net` com o `finance-tracker`.
- **Telemetria somente leitura:** lê `/proc`, sensores térmicos, arquivos do `smartd` e log de backup via mounts `:ro`, persistindo apenas o `boot_id` em volume local para distinguir reboot real de redeploy.

## Como rodar

Crie um app no [Discord Developer Portal](https://discord.com/developers/applications), ative **`Message Content Intent`** em *Bot → Privileged Gateway Intents* e gere o convite com os escopos `bot` e `applications.commands`. Todas as variáveis de ambiente e limites opcionais de alerta ficam documentados em [`.env.example`](.env.example).

**Produção (Docker Compose)**

```bash
git clone https://github.com/lennontsky/homelab-bots.git
cd homelab-bots/apps/homelab-bot
cp .env.example .env
chmod 600 .env
docker network create homelab_net || true
docker compose up -d --build
```

**Desenvolvimento e testes**

```bash
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build && pnpm test
pnpm dev
pnpm register   # opcional: sincroniza slash commands manualmente
```

## Documentação e projetos irmãos

- [Arquitetura do homelab (`docs/homelab-architecture.md`)](./docs/homelab-architecture.md)

Projetos irmãos que rodam junto no mesmo servidor:
- [`health-tracker`](https://github.com/lennontsky/health-tracker) — app local-first para saúde, hábitos, rotina e calendário familiar.
- [`finance-tracker`](https://github.com/lennontsky/finance-tracker) — finanças pessoais (PF) e empresariais (PJ) integradas ao bot pela rede interna.
- [`tab-finder`](https://github.com/lennontsky/tab-finder) — ferramenta local para buscar e abrir tablaturas Guitar Pro e TuxGuitar.
