# Plano de Migração para Linux + Docker (Home Server)

Guia de referência arquitetural para migrar o **Servidor Dedicado de Palworld**, o **`palworld-bot`** e o túnel **Playit.gg** de um host Windows para um **home-server Linux com Docker**.

---

## 1. Pré-requisitos de Hardware e Rede

- **Memória RAM recomendada:**
  - **Mínimo `16 GB` totais** (funciona, mas apertado caso o host rode outros serviços).
  - **Ideal `24 GB` ou `32 GB` totais:** garante folga confortável para o Palworld (que facilmente consome 8–14 GB com jogadores explorando o mapa) sem pressionar swap nem derrubar outros containers.
- **Armazenamento:**
  - **Mundo ativo e binários:** em SSD (`/opt/palworld`) pela velocidade de leitura/escrita dos saves.
  - **Backups `.zip`:** em disco secundário/storage (ex.: `/mnt/storage/backups/palworld`).
- **Rede:** preferir cabo Ethernet no lugar de Wi-Fi para reduzir jitter e perda de pacotes na porta UDP `8211`.

---

## 2. Arquitetura Alvo (`/opt/palworld`)

Stack isolada em `/opt/palworld/docker-compose.yml` com rede interna própria (`palworld_net`), separada de outros serviços do homelab:

```mermaid
flowchart LR
  subgraph Host["Home Server (Linux)"]
    subgraph Net["Rede Docker: palworld_net"]
      Bot["palworld-bot (mem_limit: 128m)"]
      Proxy["docker-socket-proxy (CONTAINERS=1, POST=1 p/ start)"]
      Pal["palworld-server (mem_limit: 12g–16g)"]
      Playit["playit-agent (ou serviço systemd no host)"]
    end

    SSD["/opt/palworld/data (SSD)"]
    HDD["/mnt/storage/backups/palworld (Storage)"]
  end

  Bot -->|REST API :8212 interna| Pal
  Bot -->|start / inspect| Proxy
  Bot -->|lê :ro| SSD
  Bot -->|grava .zip :rw| HDD
  Playit -->|UDP :8211| Pal
```

### Boas práticas da stack
- **Proteção contra OOM Killer:** definir `mem_limit` explícito no container `palworld-server` (ex.: `12g`–`16g`) para nunca comprometer outros serviços críticos no mesmo host.
- **REST API invisível fora da rede Docker:** **não publicar** a porta `8212/tcp` no host. O `palworld-bot` acessa `http://palworld-server:8212` internamente na `palworld_net`.
- **Permissões e convenções:**
  - Diretório `/opt/palworld` com dono não-root (ex.: `1000:1000`).
  - Arquivo `/opt/palworld/.env` com permissão `chmod 600`.

---

## 3. Adaptação no Código do `palworld-bot`

O `palworld-bot` já abstrai o controle do processo pela interface `ProcessMonitor` (`isRunning()` e `spawn()`), então a migração para Docker exige apenas **3 ajustes pontuais** (sem mexer em `ServerManager`, `InactivityMonitor` nem nos comandos Discord):

1. **Adaptador `DockerProcessMonitor`** (selecionável via variável de ambiente, ex.: `RUNTIME_MODE=windows | docker`):
   - `isRunning()` consulta o estado do container `palworld-server` via `docker-socket-proxy` restrito à `palworld_net`.
   - `spawn()` envia `POST /containers/palworld-server/start` para subir o container parado (o desligamento continua sendo feito **graciosamente via REST API** `save` + `shutdown`, nunca via `docker stop`/`kill`).
2. **Suporte ao caminho Linux no `ZipBackupService`:**
   - Além de `Config/WindowsServer/PalWorldSettings.ini`, incluir fallback para `Config/LinuxServer/PalWorldSettings.ini` (e `GameUserSettings.ini`).
3. **Dockerfile + `docker-compose.yml`:**
   - Build multi-stage leve (Node 22 Alpine, `USER node`, `mem_limit: 128m`), montando `/opt/palworld/data/Pal/Saved:ro` e `/mnt/storage/backups/palworld:rw`.

---

## 4. Migração do Save (Windows → Linux)

> [!IMPORTANT]
> Execute esta sequência exatamente nesta ordem para **não corromper nem resetar o mundo** na troca de Windows para Linux.

### Etapa A — Preparar o servidor Linux
1. Confirme a memória disponível:
   ```bash
   free -h
   ```
2. Crie a estrutura no host:
   ```bash
   sudo mkdir -p /opt/palworld/data/Pal/Saved/Config/LinuxServer /opt/palworld/data/Pal/Saved/SaveGames /mnt/storage/backups/palworld
   sudo chown -R 1000:1000 /opt/palworld /mnt/storage/backups/palworld
   ```

### Etapa B — Congelar e copiar o mundo do Windows
3. No Discord, rode **`/desligar`** no canal do bot para salvar o mundo com segurança e gerar um backup `.zip` final no Windows.
4. No Windows, abra `C:\palworld-server\Pal\Saved\Config\WindowsServer\GameUserSettings.ini` e anote o valor de **`DedicatedServerName=`** (string hexadecimal de 32 caracteres — é o `<WORLD_GUID>` que identifica a pasta do mundo).
5. Confira o nome da pasta dentro de `C:\palworld-server\Pal\Saved\SaveGames\0\` — ela deve ter exatamente o mesmo `<WORLD_GUID>`.
6. Copie `SaveGames` e as configs do Windows para o host Linux via `scp`:
   ```powershell
   scp -r "C:\palworld-server\Pal\Saved\SaveGames\0" "<usuario>@<ip-do-servidor>:/opt/palworld/data/Pal/Saved/SaveGames/"
   scp "C:\palworld-server\Pal\Saved\Config\WindowsServer\PalWorldSettings.ini" "<usuario>@<ip-do-servidor>:/opt/palworld/data/Pal/Saved/Config/LinuxServer/"
   scp "C:\palworld-server\Pal\Saved\Config\WindowsServer\GameUserSettings.ini" "<usuario>@<ip-do-servidor>:/opt/palworld/data/Pal/Saved/Config/LinuxServer/"
   ```

> [!CAUTION]
> **Armadilha clássica Windows → Linux:**
> No Linux, o Palworld lê **`Pal/Saved/Config/LinuxServer/`** (e ignora `WindowsServer/`). Além disso, se o `DedicatedServerName=` dentro de `LinuxServer/GameUserSettings.ini` não bater exatamente com o nome da pasta em `SaveGames/0/<WORLD_GUID>`, o servidor cria um mundo novo vazio do zero!

7. No servidor Linux, ajuste as permissões dos arquivos copiados:
   ```bash
   chown -R 1000:1000 /opt/palworld/data
   ```

### Etapa C — Desativar o Windows e assumir no Linux
8. No Windows:
   - Feche o app do **Playit.gg** (ou mova o túnel para o agente Linux no painel web).
   - Pare o `palworld-bot` (e remova a tarefa do Agendador de Tarefas / PM2) para **nunca rodar dois bots com o mesmo token** nem dois túneis no mesmo endereço.
9. Suba a stack `/opt/palworld` (`docker compose up -d --build`) e aponte o túnel UDP (`8211`) no **Playit.gg** para `palworld-server:8211` (ou `127.0.0.1:8211` em `network_mode: host`).

---

## 5. Checklist Pós-Migração

- [ ] `free -h` mostra a RAM esperada e `palworld-server` possui `mem_limit` configurado
- [ ] `docker logs palworld-server` confirma carregamento do mesmo `<WORLD_GUID>`
- [ ] Porta `8212` (REST API) não está publicada nem acessível fora da `palworld_net`
- [ ] `/status`, `/ligar`, `/desligar` e auto-shutdown respondem no Discord com o PC Windows desligado
- [ ] Login no jogo preserva personagem, inventário, Pals e bases
- [ ] `/desligar` cria o backup `.zip` em `/mnt/storage/backups/palworld`
