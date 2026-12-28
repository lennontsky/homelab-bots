# Guia Completo de Setup no Windows — Palworld + Playit.gg + Bot

Este guia cobre todo o passo a passo do zero para colocar o **Servidor Dedicado de Palworld**, o túnel **Playit.gg** e o **`palworld-bot`** funcionando no seu PC Windows.

---

## 1. Instalar o Palworld Dedicated Server via SteamCMD

Usar o **SteamCMD** é o jeito mais limpo e leve (sem depender da interface gráfica da Steam aberta).

1. Crie as pastas:
   - `C:\steamcmd`
   - `C:\palworld-server`
   - `C:\palworld-backups`
2. Baixe o **SteamCMD** oficial da Valve para Windows (`steamcmd.zip`) e extraia o `steamcmd.exe` dentro de `C:\steamcmd`.
3. Abra o **PowerShell** e baixe/instale o servidor de Palworld (App ID `2394010`):

```powershell
C:\steamcmd\steamcmd.exe +force_install_dir C:\palworld-server +login anonymous +app_update 2394010 validate +quit
```

> **Dica:** sempre que sair uma atualização grande do Palworld, rode esse mesmo comando com o servidor desligado para atualizar os arquivos.

---

## 2. Gerar e Configurar o `PalWorldSettings.ini` (REST API)

Na primeira instalação, a pasta `Pal\Saved\Config\WindowsServer\PalWorldSettings.ini` pode estar vazia ou ainda não existir até o servidor abrir uma primeira vez.

1. Rode o servidor uma vez por ~15 segundos para gerar os arquivos iniciais e depois feche a janela:

```powershell
C:\palworld-server\PalServer.exe
```

2. Abra o arquivo `C:\palworld-server\DefaultPalWorldSettings.ini` e copie todo o conteúdo dele para `C:\palworld-server\Pal\Saved\Config\WindowsServer\PalWorldSettings.ini`.
3. Edite `C:\palworld-server\Pal\Saved\Config\WindowsServer\PalWorldSettings.ini` garantindo os seguintes parâmetros dentro de `OptionSettings=(...)`:

```ini
[/Script/Pal.PalGameWorldSettings]
OptionSettings=(...,ServerName="Ilha dos Amigos",ServerDescription="Servidor privado",AdminPassword="TROQUE_POR_UMA_SENHA_FORTE",ServerPassword="SENHA_PARA_OS_AMIGOS_OPCIONAL",PublicPort=8211,RESTAPIEnabled=True,RESTAPIPort=8212,...)
```

> [!IMPORTANT]
> Os parâmetros críticos para o bot funcionar são:
> - `RESTAPIEnabled=True`
> - `RESTAPIPort=8212`
> - `AdminPassword="..."` (deve ser **exatamente igual** ao `PALWORLD_ADMIN_PASSWORD` no `.env` do bot)

---

## 3. Configurar o Playit.gg (Sem Abrir Porta no Roteador)

O **Playit.gg** cria um túnel direto até a porta do jogo, funcionando mesmo se sua operadora usar CGNAT e sem exigir VPN dos seus amigos.

1. Crie uma conta em [playit.gg](https://playit.gg/) e baixe o aplicativo **Playit** para Windows.
2. Abra o Playit e clique em **Add Tunnel**:
   - **Region:** escolha a mais próxima (ex.: South America / Brazil).
   - **Tunnel Type:** `UDP` (ou `Palworld` se aparecer nos presets).
   - **Local IP:** `127.0.0.1`
   - **Local Port:** `8211`
3. Copie o endereço público gerado pelo Playit (algo parecido com `exemplo-palavra.gl.at.ply.gg:12345`).
4. Coloque esse endereço em `PALWORLD_PUBLIC_ADDRESS=` no `.env` do bot para que ele apareça automaticamente nos comandos `/ligar` e `/status`.

> [!CAUTION]
> **NUNCA** crie um túnel no Playit.gg (nem libere no roteador) para a porta **`8212`**! A porta `8212` é a REST API administrativa e deve permanecer acessível apenas localmente (`127.0.0.1`).

---

## 4. Criar a Aplicação do Bot no Discord

Crie uma **aplicação separada** no Discord Developer Portal para este servidor dos amigos (não reutilize o token do `homelab-bot`):

1. Acesse o [Discord Developer Portal](https://discord.com/developers/applications) → **New Application** (ex.: `Palworld Manager`).
2. Na aba **Bot**:
   - Clique em **Reset Token** e copie o token (`DISCORD_TOKEN`).
   - Não precisa ativar *Message Content Intent* (o bot usa apenas Slash Commands e `Guilds`).
3. Na aba **General Information**:
   - Copie o **Application ID** (`DISCORD_CLIENT_ID`).
4. Na aba **OAuth2 → URL Generator**:
   - Em **Scopes**, marque **`bot`** e **`applications.commands`**.
   - Em **Bot Permissions**, marque: `View Channels`, `Send Messages`, `Embed Links`.
   - Abra a URL gerada e adicione o bot ao **servidor de Discord dos seus amigos**.
5. No Discord (com **Modo Desenvolvedor** ativado em *Configurações → Avançado*):
   - Botão direito no ícone do servidor → **Copiar ID do servidor** (`DISCORD_GUILD_ID`).
   - Botão direito no canal onde o bot pode responder → **Copiar ID do canal** (`DISCORD_CHANNEL_ID`).
   - Copie o ID do **cargo** autorizado (`DISCORD_ALLOWED_ROLE_IDS`) e/ou os **User IDs** (`DISCORD_ALLOWED_USER_IDS`).

---

## 5. Configurar o `.env` e Testar Localmente

No diretório do projeto `palworld-bot`:

```powershell
Copy-Item .env.example .env
notepad .env
```

Preencha os campos e faça o primeiro teste:

```powershell
pnpm install
pnpm test
pnpm dev
```

No canal configurado do Discord, teste:
1. `/status` — deve mostrar `🔴 Palworld — Offline`.
2. `/ligar` — deve abrir o `PalServer.exe` no Windows e mudar para `🟢 Servidor de Palworld Online!` assim que a REST API responder.
3. Conecte no Palworld colando o endereço do Playit.gg na opção **Entrar em jogo multijogador (IP)** e rode `/status` para conferir seu nick na lista.
4. Saia do jogo e teste `/desligar` — deve salvar, encerrar o processo com segurança e criar o `.zip` em `C:\palworld-backups`.

---

## 6. Rodar em Background no Windows (Inicialização Automática)

Antes de agendar, compile o projeto:

```powershell
pnpm build
```

### Opção A — Agendador de Tarefas do Windows (Nativo, sem instalar extras)

1. Abra o **Agendador de Tarefas** (`taskschd.msc`) → **Criar Tarefa...**.
2. Em **Geral**:
   - Nome: `Palworld Discord Bot`
   - Marque **Executar estando o usuário conectado ou não** (ou **Executar apenas quando o usuário estiver conectado** se preferir manter na sua sessão).
3. Em **Disparadores → Novo**:
   - Iniciar a tarefa: **Ao fazer logon** (ou **Ao inicializar**).
4. Em **Ações → Novo**:
   - Programa/script: `powershell.exe`
   - Argumentos: `-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "C:\caminho\para\palworld-bot\scripts\start-bot.ps1"`
5. Em **Condições**:
   - Desmarque *Iniciar a tarefa somente se o computador estiver conectado à energia CA* (caso seja notebook) e garanta que **Não parar se o computador ficar ocioso**.
6. Em **Configurações**:
   - Desmarque *Interromper a tarefa se ela for executada por mais de...*.

### Opção B — PM2 no Windows

Se já usa Node/PM2 no dia a dia:

```powershell
npm install -g pm2
pm2 start dist/index.js --name palworld-bot
pm2 save
```

> Os logs do bot ficam visíveis com `pm2 logs palworld-bot` (ou em `logs\bot.log` na Opção A).
