# homelab-bots

<p><a href="#" title="Português (Brasil)"><img src="assets/flags/br.svg" alt="Português (Brasil)" width="24" /></a> &nbsp; <a href="./README.en.md" title="English (US)"><img src="assets/flags/us.svg" alt="English (US)" width="24" /></a></p>

Monorepo modular em **Node.js 22 + TypeScript (`pnpm workspaces`)** reunindo os bots de Discord que uso para operar meu homelab sem expor painéis administrativos na internet — combinando **observabilidade Linux somente leitura**, **automação financeira 100% offline (OCR)** e **orquestração sob demanda de servidor dedicado de Palworld**.

Cada bot compartilha o núcleo de infraestrutura em `@homelab-bots/core`, mas roda em **runtime, token do Discord, rede e permissões totalmente isolados** (veja a [ADR-001](docs/adr/001-modular-monorepo-isolated-runtimes.md)).

## Arquitetura

```mermaid
flowchart TB
  Core["packages/bot-core<br/>(@homelab-bots/core)<br/>Zod env · Access Control · Slash Sync · Lifecycle"]

  subgraph Homelab["Runtime 1 · Linux Home Server (Docker · homelab_net)"]
    HB["apps/homelab-bot<br/>Token & Guild privados"]
    Proxy["docker-socket-proxy<br/>POST: 0 (read-only)"]
    Host["/proc · thermal · smartd (:ro)"]
    FT["finance-tracker API<br/>(rede privada)"]
    HB --> Proxy
    HB --> Host
    HB -->|OCR local PDF/Img| FT
  end

  subgraph GameHost["Runtime 2 · Game Server Host (Windows / futuro Docker)"]
    PB["apps/palworld-bot<br/>Token & Guild dos amigos"]
    Pal["PalServer Dedicated<br/>REST API 127.0.0.1:8212"]
    Zip["Backups .zip<br/>com rotação"]
    PB -->|save → shutdown / status| Pal
    PB -->|após saída graciosa| Zip
  end

  subgraph DSTHost["Runtime 3 · Roadmap (Em planejamento)"]
    DST["apps/dst-bot<br/>Don't Starve Together<br/>Master + Caves sob demanda"]
  end

  Core -. "build-time workspace dep" .-> HB
  Core -. "build-time workspace dep" .-> PB
  Core -. "planejado" .-> DST
  style DSTHost stroke-dasharray: 5 5
```

## Workspaces

| Pacote / App | Papel | Status | Destaques técnicos | Documentação |
| --- | --- | --- | --- | --- |
| [`packages/bot-core`](packages/bot-core) | Núcleo compartilhado (`@homelab-bots/core`) | Ativo | Parsers de env em Zod, controle de acesso por guild/canal/cargo/usuário, registro de slash commands v10, envio seguro de mensagens, graceful shutdown e formatadores | — |
| [`apps/homelab-bot`](apps/homelab-bot) | Observabilidade Linux + OCR financeiro | Em produção | Monitoramento com histerese (`alert-state`), detecção de reboot via `boot_id`, dead-man's switch de backup/heartbeat, acesso Docker `:ro` via proxy (`POST: 0`), OCR 100% local (`unpdf` + `tesseract` sem shell) | [README](apps/homelab-bot/README.md) · [Arquitetura](apps/homelab-bot/docs/homelab-architecture.md) |
| [`apps/palworld-bot`](apps/palworld-bot) | Orquestração de servidor de Palworld sob demanda | Em produção | `/ligar`, `/desligar [forcar]` e `/status`, bloqueio com jogadores online, shutdown gracioso via REST API (`save` → `shutdown`), auto-shutdown por inatividade, backup `.zip` com rotação e interface `ProcessMonitor` pronta para Docker | [README](apps/palworld-bot/README.md) · [Setup Windows](apps/palworld-bot/docs/setup-windows.md) · [Migração Linux/Docker](apps/palworld-bot/docs/migracao-linux-docker.md) |
| `apps/dst-bot` *(Don't Starve Together)* | Orquestração de servidor dedicado de DST sob demanda | Roadmap | Próximo bot planejado sobre `@homelab-bots/core`: controle de cluster **Master + Caves** sob demanda via Discord, save/shutdown gracioso, auto-shutdown por inatividade e backups automáticos de mundo | Em planejamento |

## Tour visual

### `homelab-bot` — Observabilidade Linux & OCR offline

![Painel /status no Discord](apps/homelab-bot/docs/images/tour-status.svg)

![Alertas com histerese e tail de logs](apps/homelab-bot/docs/images/tour-alerts-logs.svg)

![OCR offline de comprovantes no Discord](apps/homelab-bot/docs/images/tour-receipt-ocr.svg)

### `palworld-bot` — Orquestração de Game Server sob demanda

![Painel /status do palworld-bot no Discord](apps/palworld-bot/docs/images/tour-palworld-status.svg)

![Proteção de jogadores online, shutdown gracioso via REST API e backup .zip](apps/palworld-bot/docs/images/tour-palworld-shutdown.svg)

## Decisões de engenharia & segurança

- **Isolamento de blast radius ([ADR-001](docs/adr/001-modular-monorepo-isolated-runtimes.md)):** código compartilhado no build, zero compartilhamento de token, rede ou privilégio em produção — o bot do servidor dos amigos (`palworld-bot`) nunca encosta na rede privada de finanças (`homelab_net`) nem no host Linux de observabilidade.
- **Princípio do menor privilégio:** `homelab-bot` roda em container Alpine non-root (`USER node`, `256m`) falando com `tecnativa/docker-socket-proxy` em modo `POST: 0`; `palworld-bot` mantém a REST API (`8212/tcp`) estritamente em `127.0.0.1` e nunca dá `kill` forçado no processo do jogo.
- **Qualidade verificada em CI:** TypeScript 5.7 com `strict` + `noUncheckedIndexedAccess`, validação de `.env` com **Zod** no boot e **72 testes unitários em Vitest** (18 suítes) rodando a cada push/PR via GitHub Actions.

## Quickstart (Desenvolvimento & Verificação)

```bash
git clone https://github.com/lennontsky/homelab-bots.git
cd homelab-bots

pnpm install --frozen-lockfile
pnpm verify        # build + typecheck + testes em todos os workspaces
```

### Scripts da raiz

| Comando | Descrição |
| --- | --- |
| `pnpm build` | Compila `@homelab-bots/core` e todos os bots em `apps/` |
| `pnpm typecheck` | Executa checagem estrita de tipos (`tsc --noEmit`) em todo o monorepo |
| `pnpm test` | Executa toda a suíte Vitest (`bot-core`, `homelab-bot` e `palworld-bot`) |
| `pnpm verify` | Pipeline completo (`build` + `typecheck` + `test`) |
| `pnpm dev:homelab` | Inicia `apps/homelab-bot` em modo watch |
| `pnpm dev:palworld` | Inicia `apps/palworld-bot` em modo watch |

Para instruções detalhadas de deploy em produção (Docker Compose no Linux ou Agendador de Tarefas no Windows), consulte o README de cada app:
- [`apps/homelab-bot/README.md`](apps/homelab-bot/README.md)
- [`apps/palworld-bot/README.md`](apps/palworld-bot/README.md)

## Licença

Distribuído sob a licença [MIT](LICENSE).
