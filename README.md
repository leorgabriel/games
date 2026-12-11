# Truco de Mesa

Mesa de Truco, Texas Hold’em, Blackjack e Cacheta, mais um deathmatch em primeira pessoa, para amigos na mesma rede local. O servidor controla cartas, turnos, tiros e resultados; cada cliente recebe somente a própria mão. Interface em português, com cartas desenhadas em CSS e fontes incluídas no build. Não precisa de internet durante a partida.

## Requisitos e início rápido

- Node.js 20.19 ou superior (Node 22 ou 24 recomendado) e npm.
- Computador e celulares na mesma rede Wi-Fi/LAN, sem isolamento entre dispositivos.

No Windows PowerShell, use `npm.cmd` se `npm` for bloqueado pela política de scripts. No macOS/Linux, use `npm` normalmente.

```bash
npm install
npm start
```

O `npm start` compila o cliente e o servidor e abre a porta 3001 em `0.0.0.0`. Para usar outra porta:

- PowerShell: `$env:PORT=4000; npm.cmd start`
- macOS/Linux: `PORT=4000 npm start`

O terminal mostra `Acesse: http://IP:3001` para cada endereço IPv4 da máquina. Abra esse endereço nos celulares. `localhost` funciona somente no computador que está servindo. Se aparecerem vários IPs, use o da mesma rede dos convidados, normalmente `192.168.x.x` ou `10.x.x.x`.

Para descobrir o IP manualmente: `ipconfig` no Windows, `ipconfig getifaddr en0` no macOS, ou `hostname -I` no Linux.

### Firewall

Se outros dispositivos não conectarem, libere entrada TCP na porta escolhida na rede privada:

- **Windows:** Configurações → Segurança do Windows → Firewall e proteção de rede → Configurações avançadas → Regras de Entrada → Nova Regra → Porta → TCP 3001 → Permitir conexão. Marque apenas o perfil Privado. O primeiro uso do Node também pode abrir um pedido de permissão; permita em redes privadas.
- **macOS:** Ajustes do Sistema → Rede → Firewall → Opções → permita conexões de entrada para o Node.js. Se usar um firewall de terceiros, libere TCP 3001.
- **Linux:** por exemplo `sudo ufw allow 3001/tcp`; para `firewalld`, `sudo firewall-cmd --add-port=3001/tcp --permanent` e `sudo firewall-cmd --reload`.

Se o roteador tiver isolamento de clientes/AP, desative-o para essa rede. Não é necessário redirecionar porta no roteador para jogar dentro da LAN.

## FPS: deathmatch no estilo Counter-Strike 1.6

Na tela inicial, informe seu apelido e clique em **Jogar FPS**. Crie uma sala FPS, escolha duração, limite de abates (opcional), capacidade, quantidade de bots e dificuldade (fácil, médio ou difícil), compartilhe o código ou entre em uma sala aberta. Os bots só ocupam as vagas restantes quando a partida começa; um humano pode jogar sozinho com pelo menos um bot. O anfitrião escolhe a arena (Duna, Vila etc.) e inicia após todos confirmarem presença. Há uma contagem regressiva de cinco segundos. As salas FPS usam a mesma porta do aplicativo e são separadas das salas de cartas.

O servidor calcula o movimento e envia estados a 60 Hz (pensado para LAN). Cada estado leva a hora do servidor, os jogadores e a fila de eventos do tick (tiros, acertos, abates, recargas, trocas de arma, renascimentos); a lista de nomes, times e placar só vai quando muda. O cliente prevê o próprio movimento e interpola a câmera entre ticks, sincroniza o relógio com o servidor e desenha os demais com um atraso adaptativo ao jitter (35 a 100 ms). O servidor compensa o atraso voltando os alvos ao instante que o atirador via, por até 400 ms. Entrada que chega atrasada é processada em lote; sem entrada, a gravidade continua valendo. O FPS requer computador com teclado, mouse e WebGL; no celular aparece uma orientação para abrir no computador.

### Controles

Clique na cena para capturar o mouse. `WASD` move, o mouse olha e atira, `Espaço` ou a rodinha do mouse pulam (um pulo por toque, sem bhop automático), `Shift` anda em silêncio, `Ctrl` agacha, `R` recarrega, `1` a `3` troca entre primária, secundária e faca, `Tab` mostra o placar, `Enter` abre a conversa e `Esc` pausa e libera o mouse. O botão direito ergue a luneta da AWP (dois níveis de zoom) e, com a faca na mão, aplica o golpe forte. Morto, as teclas `1` a `7` escolhem o equipamento da próxima vida.

No menu de pausa dá para ajustar sensibilidade, campo de visão, volume, indicador de FPS/ping e a mira (cor, tamanho, espessura, abertura, ponto central e se ela abre conforme a imprecisão). As preferências ficam salvas neste navegador.

A sensibilidade usa a **escala do CS:GO/CS2** (graus por contagem = sensibilidade × 0,022), então dá para colar o valor que você usa lá. Há multiplicador para a luneta (como `zoom_sensitivity_ratio_mouse`), cálculo de cm por volta e eDPI a partir do DPI do mouse, e **entrada bruta**: o mouse é lido sem a aceleração do Windows, como `m_rawinput 1`, onde o navegador suporta (Chrome e Edge). A arma em primeira pessoa é desenhada com campo de visão fixo de 68° (o `viewmodel_fov` do CS:GO), num passe separado: não deforma com FOV alto e não atravessa paredes. Configurações salvas por versões antigas são convertidas.

### Movimento

A física reproduz o modelo do GoldSrc, convertida de unidades Half-Life: atrito com piso de velocidade, aceleração separada para solo e ar, e salto de 45 unidades. Disso saem naturalmente o **counter-strafe** (apertar a direção oposta freia quase instantaneamente), o **air-strafe** (girar o mouse no ar junto com a lateral ganha velocidade acima do máximo de solo) e o **bunny hop** (pular ao tocar o chão evita o atrito). Há também subida de degrau de até 18 unidades, que é o que torna as escadas do mapa caminháveis sem pular. Todas as constantes estão em `FPS_PHYSICS`, em [games/fps/shared/movement.ts](games/fps/shared/movement.ts), com o valor original do CS anotado ao lado.

Agachar, andar, correr e pular também **se sentem** na tela, e não só no número da velocidade. Agachar desce o olho em 0,22 s em vez de saltar de altura; dá para **pular agachado**, que é como se sobe em caixote alto. O balanço da passada tem duas ondas (sobe-desce a cada passo, bamboleia a cada dois) e cresce com a velocidade: com `Shift` é curto e lento, correndo é largo e rápido. O corpo pende para fora ao andar de lado, como o `cl_rollangle` do Source. O salto tem som, e o pouso dá um baque que afunda a câmera conforme a altura da queda. Nada disso entra na pontaria: são só a vista e o modelo da arma.

### Tiro

Cada arma tem um **padrão de recuo fixo e memorizável** em [games/fps/shared/recoil.ts](games/fps/shared/recoil.ts): o do AK-47 sobe e depois puxa para os lados, e aprender essa curva é o que permite controlar o spray. A mira sobe no instante do clique, prevista no cliente pela mesma tabela que o servidor usa, então não há espera pela rede. A precisão piora andando, piora muito no ar e melhora agachado e parado, e degrada a cada tiro da rajada — a regra do CS de parar para atirar vale aqui. A mira dinâmica mostra o cone real da arma.

Além do padrão, cada arma tem um **coice de vista** (`punch`, como o punch angle do CS): a tela sacode e volta sozinha, sem mexer na direção da bala. É o que separa o tranco da AWP e da escopeta do empurrãozinho da M4. A AWP e a Remington têm ainda uma **engatilhada por tiro** — ferrolho e bomba —, vista no modelo (a mão de apoio puxa a bomba para trás e devolve; o rifle tomba para o lado) e ouvida também quando é outro jogador que atira. Insistir na AWP sem esperar o ferrolho joga o cano para cima: o segundo tiro seguido sai oito graus fora.

As hitboxes são sete caixas (cabeça, peito, abdômen, dois braços e duas pernas) que **giram com o corpo** e encolhem ao agachar, com os multiplicadores do 1.6: cabeça 4x, abdômen 1,25x, peito 1x e pernas 0,75x. Todos renascem com 100 de kevlar e capacete, e o `armorRatio` de cada arma decide o que atravessa o colete. Daí sai o comportamento clássico: a AK mata de um tiro na cabeça mesmo com capacete, a M4 não, e a AWP mata de um tiro no tronco. A faca ignora o colete, e a execução pelas costas é fatal.

### Arsenal e equipamento

Primárias AK-74, M4, AWP e Remington 31, mais a faca. Sacar uma arma leva um tempo (0,45 s nos fuzis, 1,1 s na AWP, 0,6 s na escopeta, 0,3 s na faca); a AWP sem luneta é imprecisa e a luneta fecha após cada tiro. A escolha é feita na tela de renascimento (ou no lobby e no menu de pausa) e vale a partir da próxima vida, sem dinheiro. Para rebalancear, edite [games/fps/shared/weapons.ts](games/fps/shared/weapons.ts); para mudar os padrões de spray, [games/fps/shared/recoil.ts](games/fps/shared/recoil.ts).

O arsenal tem quatro armas principais e a faca: AK-74 (com cinco acabamentos escolhidos no menu de pausa em **Configurações**), M4, AWP (modelo de um CheyTac M200, com luneta) e Remington 31 (escopeta de bomba, 9 bagos), mais uma karambit desenhada no próprio código. Os modelos ficam em `client/public/models/fps/` e são gerados a partir de `docs/referencias/` por `npm run build:fps-assets`, que precisa de Python com Pillow: `ak74.glb`, `m4.glb`, `cheytac.glb` e `remington.glb` (armas, cano para -Z e origem no punho), `hands.glb` (a mão fechada que segura o cabo) e `arms.glb` (os braços de primeira pessoa, com esqueleto) e `ct.glb`/`tr.glb` (os soldados de cada time, com esqueleto, pele e os braços já na pose de tiro, cerca de 27 mil e 10 mil triângulos). Só é preciso rodar de novo se os arquivos de origem mudarem. Se um GLB não carregar, a arma some da mão e o soldado vira um boneco de caixas, sem travar o jogo.

**Os braços de primeira pessoa** são um modelo rigado de verdade (`docs/referencias/humam rig`): ombro, cotovelo, pulso e cinco dedos com quatro juntas cada, com manga do uniforme. Os dedos são fechados em punho pelo conversor — isso não muda durante o jogo — e o resto do esqueleto vai vivo para o arquivo, junto com três medidas por mão: o vão do punho fechado, o eixo desse vão e para onde a palma olha.

No jogo ([client/src/games/fps/armModel.ts](client/src/games/fps/armModel.ts)) a mão é levada ao agarre da arma e **ombro e cotovelo são resolvidos para trás, pelo triângulo**. Cada agarre em [weaponModels.ts](client/src/games/fps/weaponModels.ts) diz só três coisas — o ponto abraçado, para onde corre o cabo e para onde olha a palma —, os mesmos três números que a mão traz medidos, e o resto sai por construção. A mão de apoio segura com a **palma para cima**, a arma deitada nela e o dorso por baixo.

Os pontos de agarre são o meio da peça que a mão abraça, lidos fatiando cada GLB e conferidos desenhando a arma em faixas de 5 cm com os dois pontos marcados: o cabo da AK é z 0,00..0,05 e o guarda-mão de madeira acaba em z -0,40, onde começa o bloco de gás.

As duas mãos vestem a mesma luva, mas não são o mesmo modelo, e é de propósito. A do cabo é a mão fechada avulsa de `hands.glb`: fica no canto da tela, quase sempre meio fora de quadro, e já encaixava bem. A de apoio é o braço inteiro e rigado — é a que o jogador vê de verdade, segurando por baixo do guarda-mão. Na faca quem segura é o braço direito inteiro, porque ali a mão fica no meio da tela e o punho avulso, sem antebraço, parecia uma mão gigante solta. Uma coisa é deliberadamente não anatômica, porque em primeira pessoa o que vale é o que cabe na tela: o ombro do braço de apoio se adianta sozinho até a mão alcançar o guarda-mão, já que o rifle é desenhado mais à frente do que um corpo o poria. O ajuste é por arma e sai de medir o que faltou, sem tabela. [weaponModels.test.ts](client/src/games/fps/weaponModels.test.ts) prende o que dá para afirmar sem olhar — palma para cima, cada mão na sua peça —, porque nenhum desses erros trava o jogo nem aparece na tipagem.

Os dois times seguram a arma **na mesma pose**: o conversor leva cada pulso a um ponto fixo (cabo e guarda-mão), resolve ombro e cotovelo pelo triângulo e fecha os dedos, então não importa que os dois esqueletos sejam diferentes.

Os soldados dos outros jogadores **se mexem**, e se mexem pela pele. `scripts/games/fps/assets/build-characters.mjs` leva o esqueleto do arquivo original para dentro do GLB, com os pesos de cada vértice e a pose de segurar o fuzil gravada nos ossos. O jogo gira osso — quadril, cintura, pescoço, ombros, coxas e joelhos — e a pele acompanha sem emenda. Antes a malha saía cortada em oito peças rígidas, e cada junta abria um rasgo: a virilha do terrorista era um leque de pontas e a cabeça, pendurada no tronco com a medida absoluta, chegava a ir parar a dois metros e meio do chão.

Duas armadilhas do caminho, que o arquivo não denuncia: as matrizes inversas da pele têm de vir do **repouso**, guardado antes de posar os braços, senão a pose se anula; e a lista de ossos tem de ser a **árvore inteira da cena**, porque cada malha traz só os ossos que a pele dela usa (a camisa 27, a calça 26) e a união dos pedaços deixa osso sem pai — o esqueleto sai achatado e o corpo desmonta.

No jogo ([client/src/games/fps/characterModel.ts](client/src/games/fps/characterModel.ts)) cada junta é posta em **ângulo absoluto**, medido a partir do repouso: a cabeça olha para onde a pessoa mira aconteça o que acontecer com o tronco, e os braços não saem do lugar com a torção da passada. Como o giro de quem segura a junta é descontado por conta direta, com quatérnios guardados no carregamento, não é preciso percorrer o esqueleto a cada quadro.

**O joelho é o que faz o andar parecer andar**: girando a perna inteira no quadril, os 41° de uma passada levantam o pé 24 cm do chão e o soldado parece flutuar. O pé é posto onde ele tem de estar e os ângulos de coxa e canela saem do triângulo (cinemática inversa de dois ossos), sem folga no alcance — um milímetro a menos vira três graus de joelho, e o soldado parado ficava sempre meio agachado. O ciclo é meio apoiado, meio no ar: no apoio o pé recua em linha reta exatamente à velocidade do corpo, por isso não patina, e no balanço volta à frente levantando num arco. O quadril sobe e desce sozinho, porque baixa só o necessário para a perna mais esticada ainda alcançar o chão — a queda é limitada a 5 cm para o corpo visto não ficar mais baixo que a caixa de acerto. A fase anda com o caminho percorrido, nunca com o relógio, então a cadência acompanha a velocidade e a perna nunca corre no lugar.

A arma entra num nó dentro do osso da mão, sem o giro nem a escala dele, e por isso acompanha a mão de verdade. [characterModel.test.ts](client/src/games/fps/characterModel.test.ts) monta um esqueleto de mentira com medidas de gente, e de propósito com ossos tortos em repouso, para cobrar o que não aparece na tipagem: cada junta no ponto medido, o corpo na altura de gente em qualquer pose, os pés no chão ao longo da passada e a arma chegando na mão sem giro nem escala.

Os mapas são desenhados em tamanho grande e **encolhidos na horizontal** (65% em Duna e Vila, 75% em Mirante, ver `compact` em [games/fps/shared/map.ts](games/fps/shared/map.ts)), para partidas de 2x2 se encontrarem logo; paredes, degraus e caixotes mantêm a altura. As texturas são pintadas no navegador, com relevo na qualidade Alta, em [client/src/games/fps/mapTextures.ts](client/src/games/fps/mapTextures.ts).

No lobby, clicar num mapa mostra a vista aérea dele, entre os soldados CT e TR, e cada arma aparece com a sua imagem. As imagens são renderizadas no navegador a partir dos mesmos modelos do jogo, com fundo transparente ([client/src/games/fps/thumbnails.ts](client/src/games/fps/thumbnails.ts)).

Os bots usam no servidor as mesmas rotinas de movimento, colisão, munição e tiro dos jogadores. A dificuldade ajusta tempo de reação, erro de mira, tamanho da rajada, alcance de engajamento e quanto o bot compensa o padrão de recuo; cada nível também tem seu próprio loadout. Eles freiam antes de abrir fogo e avançam em vez de desperdiçar o pente em alvo longe demais. Medida em banco determinístico, a precisão fica em torno de 45% / 93% / 98% a 8 metros e 5% / 31% / 65% a 20 metros, do fácil ao difícil.

Execute `npm run simulate:fps` para simular 10 jogadores, incluindo 9 bots, por 180 segundos reais; configure outro tempo com `FPS_SIM_DURATION_SECONDS` ou `--seconds=N`. O script informa o tempo médio do tick e verifica estados inválidos e crescimento de memória residente. O limite de salas FPS simultâneas é 12 por padrão e pode ser definido com `FPS_MAX_ROOMS`.

A partida termina pelo tempo configurado ou ao alcançar o limite de abates; os desempates usam mortes e tiros na cabeça. A tela final mostra abates, mortes, headshots e precisão, e o anfitrião pode iniciar uma revanche. Na rede local, prefira cabo ou Wi-Fi de 5 GHz e feche abas pesadas do navegador.

## Como jogar

1. Digite um apelido e crie uma sala. Compartilhe o código de cinco caracteres ou peça aos amigos que escolham a sala na lista.
2. O anfitrião escolhe Paulista/Mineiro, 1x1/2x2/3x3, meta de pontos, relógio e regras da casa. Todos escolhem assento; o anfitrião pode preencher lugares vazios com bots e trocar dois assentos. Parceiros ocupam posições alternadas.
3. Com pelo menos dois participantes, o anfitrião inicia; assentos livres podem permanecer vazios. No Truco, toque em uma carta para jogá-la. Na sua vez, você pode pedir Truco; o time adversário aceita, corre ou aumenta. O primeiro adversário a responder decide pelo time, salvo na opção “só o próximo jogador”.
4. Teclas `1`, `2`, `3` jogam cartas no desktop; `T` pede Truco. Há reações rápidas, chat, placar, histórico de rodadas e log de eventos. A opção de bloquear chat durante a mão impede mensagens livres enquanto a jogada está ativa.
5. Ao fim, o anfitrião pode iniciar uma revanche. O apelido e o token de reconexão ficam no `localStorage` deste navegador.

O jogo pausa até 60 segundos quando alguém desconecta. Depois, um bot assume o assento temporariamente; o jogador pode voltar usando o mesmo navegador. Se o anfitrião sair pelo botão, outro humano assume o controle da sala.

## Regras implementadas

O baralho tem 40 cartas: `4, 5, 6, 7, Q, J, K, A, 2, 3` de paus, copas, espadas e ouros. Cada jogador recebe três cartas. O time com duas rodadas vencidas ganha a mão. Uma rodada empatada favorece a primeira rodada que teve vencedor; se as três empatarem, ninguém pontua por padrão. O líder da próxima rodada é quem jogou a carta vencedora; se houve empate, continua quem liderou a rodada. O jogador que abre a mão gira a cada mão.

### Paulista

- Uma carta aberta, a **vira**, determina o valor das manilhas: o próximo valor na sequência `4 → 5 → 6 → 7 → Q → J → K → A → 2 → 3 → 4`. Entre manilhas: paus > copas > espadas > ouros.
- Demais cartas: `3 > 2 > A > K > J > Q > 7 > 6 > 5 > 4` (exceto o valor que virou manilha).
- Escada: `1 → 3 (Truco) → 6 (Seis) → 9 (Nove) → 12 (Doze)`. Correr entrega ao adversário o valor anterior ao pedido recusado.
- Aos 11 pontos, um time decide se joga a mão valendo 3 ou corre e entrega 1 ponto. Não há Truco nessa mão. Por padrão, o time vê as cartas dos parceiros. Em 11 a 11, se a regra de mão de ferro estiver ligada, todas as cartas são jogadas às cegas, sem Truco, valendo a partida.

### Mineiro

- Manilhas fixas, sem vira: `4♣ > 7♥ > A♠ > 7♦`. Depois: `3 > 2 > A (copas/ouros) > K > J > Q > 7 (espadas/paus) > 6 > 5 > 4` restante. Cartas do mesmo nível empatam.
- Escada regional padrão: `2 → 4 (Truco) → 10 (Seis) → 12 (Doze)`. Edite `MINEIRO_STAKES` em [games/truco/engine/rules.mineiro.ts](games/truco/engine/rules.mineiro.ts) para outra variação regional; mantenha os valores em ordem crescente. Depois rode `npm start` novamente.
- A **mão de dez** acontece quando um time chega a 10 pontos por padrão. O time decide jogar valendo 4 ou correr, cedendo 2. O ponto que ativa a decisão pode ser alterado ao criar a sala (`maoEspecialNoPontoN`). Se ambos estiverem exatamente no ponto especial e mão de ferro estiver ligada, jogam às cegas valendo a partida. Esta é uma escolha de regra da casa, pois tradições mineiras variam.

### Regras da casa

- Carta encoberta nas rodadas 2 e 3; mão de ferro ligada/desligada.
- Três empates: ninguém pontua ou pontua quem foi mão.
- Resposta ao Truco: qualquer adversário ou somente o próximo jogador na ordem.
- Bloqueio do chat durante a mão; visualização das cartas dos parceiros na mão especial.
- Treino com bots: o placar não muda; as mãos continuam indefinidamente.

## Torneio de Texas Hold’em

Ao criar uma sala, escolha Poker e configure lugares (2 a 9), pilha inicial, small blind, big blind e duração dos níveis. O torneio é gratuito, começa com pilhas iguais, não permite recompras e termina quando resta um jogador com fichas.

Cada mão distribui duas cartas privadas por jogador. As apostas acontecem no pré-flop, flop (três cartas comunitárias), turn e river. É possível desistir, passar, pagar, aumentar ou ir all-in. O pote é dividido entre mãos empatadas e potes secundários; cartas privadas só são reveladas no showdown para quem ainda disputa o pote.

O botão e os blinds avançam a cada mão. A progressão inicial padrão é 50/100 → 75/150 → 100/200 → 150/300 → 200/400, escalada proporcionalmente quando os blinds iniciais são personalizados.

## Blackjack

Ao criar a sala, escolha Blackjack e de 1 a 7 lugares, a pilha inicial, a aposta mínima e a aposta máxima. A mínima não pode passar da máxima, e a máxima não pode passar da pilha inicial. A mesa usa seis baralhos embaralhados juntos; o sapato é refeito quando sobram menos de 78 cartas no início de uma rodada.

Cada rodada começa pelas apostas: escolha o valor dentro dos limites ou toque em **Não jogar** para ficar de fora. Quem termina com menos fichas que a aposta mínima pode **Recarregar** e voltar com a pilha inicial. Quando todos respondem, cada participante recebe duas cartas e o dealer recebe duas, sendo a segunda escondida até o fim da rodada.

Ás vale 1 ou 11, o que for melhor para a mão; figuras valem 10. Vinte e um com as duas primeiras cartas é blackjack natural e paga 3:2. Na sua vez você pode **Pedir carta**, **Parar**, **Dobrar** (só com duas cartas, dobrando a aposta e recebendo uma única carta), **Dividir** (duas cartas de mesmo valor, até quatro mãos na mesma rodada) ou **Render-se** (devolve metade da aposta e encerra a mão). Mãos divididas não podem se render, e um par de ases dividido recebe uma carta em cada mão e para automaticamente, sem nova divisão.

Quando a primeira carta do dealer é um ás, todos recebem a oferta de **seguro**, que custa metade da aposta e paga 2:1 se o dealer tiver blackjack. Depois que todos jogam, o dealer compra até alcançar 17 ou mais e para em 17, inclusive no 17 com ás (soft 17). Empate devolve a aposta.

Cada decisão tem 60 segundos. Esgotado o tempo, quem não apostou fica de fora da rodada, quem não respondeu ao seguro o recusa e quem está jogando para automaticamente. Lugares com bot jogam por estratégia básica. Uma nova rodada começa cerca de três segundos e meio depois do acerto das apostas.

## Cacheta

Ao criar a sala, escolha Cacheta e de 2 a 5 lugares. A partida pode começar com pelo menos dois participantes, incluindo bots, sem preencher todos os lugares. Cada participante recebe nove cartas de dois baralhos de 52 cartas; os Jokers impressos não são usados.

Na sua vez, compre do monte ou do topo do descarte. Selecione uma carta e descarte-a para passar a vez. Se as outras nove cartas formarem trincas de mesmo valor e naipes diferentes e/ou sequências do mesmo naipe, selecione a carta que sobra e toque em **Bater**. O servidor valida a combinação e revela os jogos do vencedor.

A **vira** determina o curinga: o valor seguinte, nos dois naipes da mesma cor. Vários curingas podem entrar na mesma combinação, desde que haja pelo menos uma carta natural. O ás pode iniciar `A-2-3` ou terminar `Q-K-A`; `K-A-2` não vale. Não há vidas, apostas nem compra fora da vez. Quem bate vence a partida; o anfitrião pode iniciar outra na mesma sala. Quando o monte acaba, o descarte é reembaralhado, preservando a carta do topo.

## Desenvolvimento e verificação

```bash
npm run dev       # Vite na porta 5173, API/Socket.IO na 3001
npm test          # testes do motor
npm run build     # TypeScript e build do cliente
npm run simulate  # 10 partidas completas com bots por variante e formato
npm run smoke     # após o build: servidor real, dois sockets, privacidade e validação
npm run smoke:blackjack # smoke da mesa de Blackjack
npm run smoke:cacheta # após o build: sala e turnos reais da Cacheta
npm run smoke:fps # após o build: salas FPS e isolamento das cartas
npm run smoke:fps:network # após o build: dois jogadores, reconexão e dez clientes simulados
npm run simulate:fps # sala real com 10 jogadores/9 bots por 180 s
npm run simulate:fps -- --seconds=12 # smoke de 12 s
npm run check:poker:layout # após o build: layout da mesa de pôquer no Chrome local
node scripts/games/fps/fps-browser-check.mjs --with-guest # após o build: interface FPS, avatar remoto e Pointer Lock no Chrome local
```

### Estrutura do projeto

- `games/truco/`, `games/poker/`, `games/blackjack/`, `games/cacheta/`: regras e bots organizados por modalidade.
- `games/fps/`: servidor e módulos compartilhados do FPS. Em `shared/`: `movement.ts` (física GoldSrc), `recoil.ts` (padrões de spray e cone de imprecisão), `hitboxes.ts` (caixas por região), `weapons.ts` (arsenal e armadura) e `map.ts` (mapa, surgimentos e navegação).
- `client/src/games/`: componentes e estilos da interface, separados por jogo.
- `client/src/App.tsx`: integração das telas e navegação; `client/src/main.tsx`: inicialização do React.
- `server/`: salas, Socket.IO e estado autoritativo compartilhado.
- `shared/`: protocolo, tipo comum de jogador e utilitários usados entre cliente e servidor.
- `scripts/games/`: simulações e smoke checks organizados por modalidade.
- `client/src/games/fps/`: cena 3D, HUD, modelos das armas (`weaponModels.ts`) e áudio sintetizado (`FpsAudio.ts`).
- `docs/`: briefings e capturas de referência.

O estado das salas é mantido em memória. Reiniciar o servidor encerra as partidas abertas.

