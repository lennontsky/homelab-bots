# `palworld-bot`

<p><a href="#" title="Português (Brasil)"><img src="../../assets/flags/br.svg" alt="Português (Brasil)" width="24" /></a> &nbsp; <a href="./README.en.md" title="English (US)"><img src="../../assets/flags/us.svg" alt="English (US)" width="24" /></a></p>

Bot de Discord em **Node.js + TypeScript (`discord.js` v14)** para ligar, desligar com segurança, monitorar e fazer backup automático de um **servidor dedicado de Palworld** sob demanda — sem manter o servidor comendo RAM 24/7, sem expor a REST API administrativa na internet e sem risco de corromper o save.

## Funcionalidades

- **`/ligar`**: inicia o `PalServer.exe` evitando instâncias duplicadas (verifica trava de estado, processos ativos no Windows e resposta da REST API) e avisa no Discord assim que o mundo estiver pronto para conexão.
- **`/desligar [forcar]`**:
  - Bloqueia o desligamento se houver jogadores online (listando quem está jogando), a menos que `forcar:True` seja usado — enviando aviso e contagem regressiva dentro do chat do jogo.
  - **Nunca mata o processo à força:** executa `POST /v1/api/save` → `POST /v1/api/shutdown`, aguarda o encerramento completo do processo e só então dispara o backup.
- **`/status`**: exibe estado atual (`Online` / `Iniciando` / `Desligando` / `Offline`), endereço de conexão (ex.: Playit.gg), jogadores conectados, tempo ligado, FPS do servidor, contagem de inatividade e último backup.
- **Auto-shutdown por inatividade**: desliga o servidor automaticamente após `AUTO_SHUTDOWN_IDLE_MINUTES` (padrão `30` min) com `0` jogadores, enviando aviso prévio de 5 minutos no canal.
- **Backup automático `.zip`**: compacta `Pal\Saved\SaveGames` e `PalWorldSettings.ini` após cada desligamento seguro (ignorando `Logs/` e `Crashes/`) com rotação configurável (`BACKUP_RETENTION_COUNT`).
- **Controle de acesso estrito**: comandos só respondem no `DISCORD_GUILD_ID` e `DISCORD_CHANNEL_ID` configurados; `/ligar` e `/desligar` exigem cargo ou User ID na whitelist.

## Tour visual

**Painel `/status`** — estado do servidor, jogadores online, FPS, endereço de conexão, inatividade e último backup em um único embed.

![Painel /status do palworld-bot no Discord](docs/images/tour-palworld-status.svg)

**Shutdown seguro & backups rotativos** — bloqueio automático com jogadores online, sequência `save` → `shutdown` via REST API (sem force-kill) e compactação `.zip` com retenção.

![Fluxo de shutdown seguro e backup .zip no Discord](docs/images/tour-palworld-shutdown.svg)

## Como funciona

- **Stack:** Node.js 22+ (ESM), TypeScript 5.7 (`strict` + `noUncheckedIndexedAccess`), `discord.js` v14, Zod, `archiver` e suíte de **35 testes unitários em Vitest** (7 arquivos cobrindo configuração, controle de acesso, cliente REST, monitor de processo, gerenciador de estado, inatividade e backups).
- **Arquitetura desacoplada:** a orquestração (`ServerManager` e `InactivityMonitor`) conversa com o sistema operacional através da interface `ProcessMonitor`, pronta para receber um adaptador Docker no Linux sem alterar regras de negócio nem comandos Discord.
- **Execução em background no Windows:** scripts prontos em [`scripts/`](./scripts/) (`register-task.ps1`, `start-bot.ps1`, `launch-hidden.vbs`) com registro no Agendador de Tarefas, proteção contra instância duplicada via PID/WMI e rotação automática de logs.

## Requisitos & Guias

- **Node.js >= 22** e **pnpm**
- **Palworld Dedicated Server** no Windows com `RESTAPIEnabled=True` no `PalWorldSettings.ini`
- Guia passo a passo (SteamCMD, `PalWorldSettings.ini`, Playit.gg, Discord e background no Windows): [`docs/setup-windows.md`](./docs/setup-windows.md)
- Plano arquitetural de migração para Linux + Docker: [`docs/migracao-linux-docker.md`](./docs/migracao-linux-docker.md)

## Quickstart

```powershell
Copy-Item .env.example .env
# Preencha o .env com os tokens/IDs do Discord e caminhos do Palworld

pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

### Scripts disponíveis

| Comando | Descrição |
| --- | --- |
| `pnpm dev` | Roda o bot em modo desenvolvimento com reload (`tsx watch`) |
| `pnpm build` | Compila TypeScript para `dist/` |
| `pnpm start` | Executa a versão compilada (`dist/index.js`) |
| `pnpm typecheck` | Verifica tipagem estrita (`tsc --noEmit`) |
| `pnpm test` | Executa os testes unitários (`vitest run`) |
| `pnpm register` | Sincroniza manualmente os comandos slash no servidor configurado |

## Segurança

- A **REST API** (`8212/tcp`) deve permanecer restrita a `127.0.0.1` — nunca encaminhe a porta `8212` no Playit.gg ou no roteador (apenas `8211/udp` do jogo).
- A configuração é validada com **Zod** no boot (falha rápido se faltar whitelist ou credenciais).
- O arquivo `.env` está no `.gitignore` e não deve ser versionado.

## Licença

Distribuído sob a licença [MIT](../../LICENSE).
