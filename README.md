# Truco de Mesa

Mesa de Truco, Texas Holdâ€™em, Blackjack e Cacheta para amigos na mesma rede local. O servidor controla cartas, turnos e resultados; cada cliente recebe somente a prÃ³pria mÃ£o. Interface em portuguÃªs, com cartas desenhadas em CSS e fontes incluÃ­das no build. NÃ£o precisa de internet durante a partida.

## Requisitos e inÃ­cio rÃ¡pido

- Node.js 20.19 ou superior (Node 22 ou 24 recomendado) e npm.
- Computador e celulares na mesma rede Wi-Fi/LAN, sem isolamento entre dispositivos.

No Windows PowerShell, use `npm.cmd` se `npm` for bloqueado pela polÃ­tica de scripts. No macOS/Linux, use `npm` normalmente.

```bash
npm install
npm start
```

O `npm start` compila o cliente e o servidor e abre a porta 3001 em `0.0.0.0`. Para usar outra porta:

- PowerShell: `$env:PORT=4000; npm.cmd start`
- macOS/Linux: `PORT=4000 npm start`

O terminal mostra `Acesse: http://IP:3001` para cada endereÃ§o IPv4 da mÃ¡quina. Abra esse endereÃ§o nos celulares. `localhost` funciona somente no computador que estÃ¡ servindo. Se aparecerem vÃ¡rios IPs, use o da mesma rede dos convidados, normalmente `192.168.x.x` ou `10.x.x.x`.

Para descobrir o IP manualmente: `ipconfig` no Windows, `ipconfig getifaddr en0` no macOS, ou `hostname -I` no Linux.

## FPS: Etapa 6 (bots, simulaÃ§Ã£o e documentaÃ§Ã£o)

Na tela inicial, informe seu apelido e clique em **Jogar FPS**. Crie uma sala FPS, escolha duraÃ§Ã£o, limite de abates (opcional), capacidade, quantidade de bots e dificuldade (fÃ¡cil, mÃ©dio ou difÃ­cil), compartilhe o cÃ³digo ou entre em uma sala aberta. Os bots sÃ³ ocupam as vagas restantes quando a partida comeÃ§a; um humano pode jogar sozinho com pelo menos um bot. O anfitriÃ£o inicia a arena **PÃ¡tio de Areia** apÃ³s todos confirmarem presenÃ§a. HÃ¡ uma contagem regressiva de cinco segundos. As salas FPS usam a mesma porta do aplicativo e sÃ£o separadas das salas de cartas.

Os participantes jÃ¡ se veem e se movimentam juntos. O servidor calcula o movimento a 60 Hz e envia estados a 20 Hz; o cliente prevÃª o prÃ³prio movimento e suaviza os demais. O FPS requer computador com teclado, mouse e WebGL; no celular aparece uma orientaÃ§Ã£o para abrir no computador.

Clique na cena para capturar o mouse. Use `WASD` para mover, mouse para olhar e atirar, `EspaÃ§o` para pular, `Shift` para andar lentamente, `Ctrl` para agachar, `R` para recarregar, `1` a `5` para trocar de arma, `Tab` para consultar o placar, `Enter` para conversar e `Esc` para pausar/liberar o mouse. No menu de pausa, ajuste sensibilidade, campo de visÃƒÂ£o, volume e indicador de FPS/ping; essas preferÃƒÂªncias ficam salvas neste navegador. A partida termina pelo tempo configurado ou ao alcanÃ§ar o limite de abates; os desempates usam mortes e tiros na cabeÃ§a. A tela final mostra abates, mortes, headshots e precisÃ£o, e o anfitriÃ£o pode iniciar uma revanche. O servidor calcula tiros, colisÃµes com paredes, dano por regiÃ£o, muniÃ§Ã£o, eliminaÃ§Ãµes e respawn com proteÃ§Ã£o temporÃ¡ria. O mapa fica em [games/fps/shared/map.ts](games/fps/shared/map.ts), movimento e colisÃ£o em [games/fps/shared/movement.ts](games/fps/shared/movement.ts), e as armas em [games/fps/shared/weapons.ts](games/fps/shared/weapons.ts). O limite de salas FPS simultÃ¢neas Ã© 12 por padrÃ£o e pode ser definido com `FPS_MAX_ROOMS` no servidor.

Bots utilizam no servidor as mesmas rotinas de movimento, colisÃ£o, muniÃ§Ã£o e tiro dos jogadores. A dificuldade ajusta reaÃ§Ã£o e dispersÃ£o. Execute `npm run simulate:fps` para simular 10 jogadores, incluindo 9 bots, por 180 segundos reais; configure outro tempo com `FPS_SIM_DURATION_SECONDS`. O script informa o tempo mÃ©dio do tick e verifica estados invÃ¡lidos e crescimento de memÃ³ria residente.

Para balancear armas, edite `games/fps/shared/weapons.ts`; para caminhos de navegaÃ§Ã£o e pontos de surgimento, edite `games/fps/shared/map.ts`. Na rede local, prefira cabo ou Wi-Fi de 5 GHz e feche abas pesadas do navegador.

### Firewall

Se outros dispositivos nÃ£o conectarem, libere entrada TCP na porta escolhida na rede privada:

- **Windows:** ConfiguraÃ§Ãµes â†’ SeguranÃ§a do Windows â†’ Firewall e proteÃ§Ã£o de rede â†’ ConfiguraÃ§Ãµes avanÃ§adas â†’ Regras de Entrada â†’ Nova Regra â†’ Porta â†’ TCP 3001 â†’ Permitir conexÃ£o. Marque apenas o perfil Privado. O primeiro uso do Node tambÃ©m pode abrir um pedido de permissÃ£o; permita em redes privadas.
- **macOS:** Ajustes do Sistema â†’ Rede â†’ Firewall â†’ OpÃ§Ãµes â†’ permita conexÃµes de entrada para o Node.js. Se usar um firewall de terceiros, libere TCP 3001.
- **Linux:** por exemplo `sudo ufw allow 3001/tcp`; para `firewalld`, `sudo firewall-cmd --add-port=3001/tcp --permanent` e `sudo firewall-cmd --reload`.

Se o roteador tiver isolamento de clientes/AP, desative-o para essa rede. NÃ£o Ã© necessÃ¡rio redirecionar porta no roteador para jogar dentro da LAN.

## Como jogar

1. Digite um apelido e crie uma sala. Compartilhe o cÃ³digo de cinco caracteres ou peÃ§a aos amigos que escolham a sala na lista.
2. O anfitriÃ£o escolhe Paulista/Mineiro, 1x1/2x2/3x3, meta de pontos, relÃ³gio e regras da casa. Todos escolhem assento; o anfitriÃ£o pode preencher lugares vazios com bots e trocar dois assentos. Parceiros ocupam posiÃ§Ãµes alternadas.
3. Com pelo menos dois participantes, o anfitriÃ£o inicia; assentos livres podem permanecer vazios. No Truco, toque em uma carta para jogÃ¡-la. Na sua vez, vocÃª pode pedir Truco; o time adversÃ¡rio aceita, corre ou aumenta. O primeiro adversÃ¡rio a responder decide pelo time, salvo na opÃ§Ã£o â€œsÃ³ o prÃ³ximo jogadorâ€.
4. Teclas `1`, `2`, `3` jogam cartas no desktop; `T` pede Truco. HÃ¡ reaÃ§Ãµes rÃ¡pidas, chat, placar, histÃ³rico de rodadas e log de eventos. A opÃ§Ã£o de bloquear chat durante a mÃ£o impede mensagens livres enquanto a jogada estÃ¡ ativa.
5. Ao fim, o anfitriÃ£o pode iniciar uma revanche. O apelido e o token de reconexÃ£o ficam no `localStorage` deste navegador.

O jogo pausa atÃ© 60 segundos quando alguÃ©m desconecta. Depois, um bot assume o assento temporariamente; o jogador pode voltar usando o mesmo navegador. Se o anfitriÃ£o sair pelo botÃ£o, outro humano assume o controle da sala.

## Regras implementadas

O baralho tem 40 cartas: `4, 5, 6, 7, Q, J, K, A, 2, 3` de paus, copas, espadas e ouros. Cada jogador recebe trÃªs cartas. O time com duas rodadas vencidas ganha a mÃ£o. Uma rodada empatada favorece a primeira rodada que teve vencedor; se as trÃªs empatarem, ninguÃ©m pontua por padrÃ£o. O lÃ­der da prÃ³xima rodada Ã© quem jogou a carta vencedora; se houve empate, continua quem liderou a rodada. O jogador que abre a mÃ£o gira a cada mÃ£o.

### Paulista

- Uma carta aberta, a **vira**, determina o valor das manilhas: o prÃ³ximo valor na sequÃªncia `4 â†’ 5 â†’ 6 â†’ 7 â†’ Q â†’ J â†’ K â†’ A â†’ 2 â†’ 3 â†’ 4`. Entre manilhas: paus > copas > espadas > ouros.
- Demais cartas: `3 > 2 > A > K > J > Q > 7 > 6 > 5 > 4` (exceto o valor que virou manilha).
- Escada: `1 â†’ 3 (Truco) â†’ 6 (Seis) â†’ 9 (Nove) â†’ 12 (Doze)`. Correr entrega ao adversÃ¡rio o valor anterior ao pedido recusado.
- Aos 11 pontos, um time decide se joga a mÃ£o valendo 3 ou corre e entrega 1 ponto. NÃ£o hÃ¡ Truco nessa mÃ£o. Por padrÃ£o, o time vÃª as cartas dos parceiros. Em 11 a 11, se a regra de mÃ£o de ferro estiver ligada, todas as cartas sÃ£o jogadas Ã s cegas, sem Truco, valendo a partida.

### Mineiro

- Manilhas fixas, sem vira: `4â™£ > 7â™¥ > Aâ™  > 7â™¦`. Depois: `3 > 2 > A (copas/ouros) > K > J > Q > 7 (espadas/paus) > 6 > 5 > 4` restante. Cartas do mesmo nÃ­vel empatam.
- Escada regional padrÃ£o: `2 â†’ 4 (Truco) â†’ 10 (Seis) â†’ 12 (Doze)`. Edite `MINEIRO_STAKES` em [games/truco/engine/rules.mineiro.ts](games/truco/engine/rules.mineiro.ts) para outra variaÃ§Ã£o regional; mantenha os valores em ordem crescente. Depois rode `npm start` novamente.
- A **mÃ£o de dez** acontece quando um time chega a 10 pontos por padrÃ£o. O time decide jogar valendo 4 ou correr, cedendo 2. O ponto que ativa a decisÃ£o pode ser alterado ao criar a sala (`maoEspecialNoPontoN`). Se ambos estiverem exatamente no ponto especial e mÃ£o de ferro estiver ligada, jogam Ã s cegas valendo a partida. Esta Ã© uma escolha de regra da casa, pois tradiÃ§Ãµes mineiras variam.

### Regras da casa

- Carta encoberta nas rodadas 2 e 3; mÃ£o de ferro ligada/desligada.
- TrÃªs empates: ninguÃ©m pontua ou pontua quem foi mÃ£o.
- Resposta ao Truco: qualquer adversÃ¡rio ou somente o prÃ³ximo jogador na ordem.
- Bloqueio do chat durante a mÃ£o; visualizaÃ§Ã£o das cartas dos parceiros na mÃ£o especial.
- Treino com bots: o placar nÃ£o muda; as mÃ£os continuam indefinidamente.

## Torneio de Texas Holdâ€™em

Ao criar uma sala, escolha Poker e configure lugares (2 a 9), pilha inicial, small blind, big blind e duraÃ§Ã£o dos nÃ­veis. O torneio Ã© gratuito, comeÃ§a com pilhas iguais, nÃ£o permite recompras e termina quando resta um jogador com fichas.

Cada mÃ£o distribui duas cartas privadas por jogador. As apostas acontecem no prÃ©-flop, flop (trÃªs cartas comunitÃ¡rias), turn e river. Ã‰ possÃ­vel desistir, passar, pagar, aumentar ou ir all-in. O pote Ã© dividido entre mÃ£os empatadas e potes secundÃ¡rios; cartas privadas sÃ³ sÃ£o reveladas no showdown para quem ainda disputa o pote.

O botÃ£o e os blinds avanÃ§am a cada mÃ£o. A progressÃ£o inicial padrÃ£o Ã© 50/100 â†’ 75/150 â†’ 100/200 â†’ 150/300 â†’ 200/400, escalada proporcionalmente quando os blinds iniciais sÃ£o personalizados.

## Cacheta

Ao criar a sala, escolha Cacheta e de 2 a 5 lugares. A partida pode comeÃ§ar com pelo menos dois participantes, incluindo bots, sem preencher todos os lugares. Cada participante recebe nove cartas de dois baralhos de 52 cartas; os Jokers impressos nÃ£o sÃ£o usados.

Na sua vez, compre do monte ou do topo do descarte. Selecione uma carta e descarte-a para passar a vez. Se as outras nove cartas formarem trincas de mesmo valor e naipes diferentes e/ou sequÃªncias do mesmo naipe, selecione a carta que sobra e toque em **Bater**. O servidor valida a combinaÃ§Ã£o e revela os jogos do vencedor.

A **vira** determina o curinga: o valor seguinte, nos dois naipes da mesma cor. VÃ¡rios curingas podem entrar na mesma combinaÃ§Ã£o, desde que haja pelo menos uma carta natural. O Ã¡s pode iniciar `A-2-3` ou terminar `Q-K-A`; `K-A-2` nÃ£o vale. NÃ£o hÃ¡ vidas, apostas nem compra fora da vez. Quem bate vence a partida; o anfitriÃ£o pode iniciar outra na mesma sala. Quando o monte acaba, o descarte Ã© reembaralhado, preservando a carta do topo.

## Desenvolvimento e verificaÃ§Ã£o

```bash
npm run dev       # Vite na porta 5173, API/Socket.IO na 3001
npm test          # testes do motor
npm run build     # TypeScript e build do cliente
npm run simulate  # 10 partidas completas com bots por variante e formato
npm run smoke     # apÃ³s o build: servidor real, dois sockets, privacidade e validaÃ§Ã£o
npm run smoke:blackjack # smoke da mesa de Blackjack
npm run smoke:cacheta # apÃ³s o build: sala e turnos reais da Cacheta
npm run smoke:fps # apÃ³s o build: salas FPS e isolamento das cartas
npm run smoke:fps:network # apÃ³s o build: dois jogadores, reconexÃ£o e dez clientes simulados
npm run simulate:fps # sala real com 10 jogadores/9 bots por 180 s
npm run simulate:fps -- --seconds=12 # smoke de 12 s
node scripts/games/fps/fps-browser-check.mjs --with-guest # apÃ³s o build: interface FPS, avatar remoto e Pointer Lock no Chrome local
```

### Estrutura do projeto

- `games/truco/`, `games/poker/`, `games/blackjack/`, `games/cacheta/`: regras e bots organizados por modalidade.
- `games/fps/`: cliente, servidor e módulos compartilhados do FPS.
- `client/src/games/`: componentes e estilos da interface, separados por jogo.
- `client/src/App.tsx`: integração das telas e navegação; `client/src/main.tsx`: inicialização do React.
- `server/`: salas, Socket.IO e estado autoritativo compartilhado.
- `shared/`: protocolo, tipo comum de jogador e utilitários usados entre cliente e servidor.
- `scripts/games/`: simulações e smoke checks organizados por modalidade.
- `docs/`: briefings e capturas de referência.

O estado das salas é mantido em memória. Reiniciar o servidor encerra as partidas abertas.

