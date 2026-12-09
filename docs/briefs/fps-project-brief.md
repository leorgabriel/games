# Prompt para o Codex: Jogo de Truco Multiplayer (Paulista e Mineiro)

Você é um engenheiro full-stack sênior e designer de UI. Construa um jogo de TRUCO multiplayer em tempo real, como aplicação web moderna, que eu vou rodar na minha máquina e amigos vão acessar pela rede local usando meu IP (ex.: http://192.168.x.x:3000). Toda a interface e os textos devem estar em português do Brasil.

## 1. STACK E EXECUÇÃO

- Node.js + TypeScript. Servidor com Express + Socket.IO (WebSocket). Frontend em React + Vite + Tailwind CSS (ou stack equivalente que você justifique), com Framer Motion para animações.
- Um único comando para instalar e rodar: `npm install && npm start`. Esse comando faz o build do frontend e sobe tudo (API + WebSocket + arquivos estáticos) em uma única porta (padrão 3000, configurável por variável PORT).
- O servidor deve escutar em 0.0.0.0. Ao iniciar, imprima no terminal TODOS os IPs de rede local (ex.: "Acesse: http://192.168.0.15:3000") e inclua no README instruções para liberar a porta no firewall do Windows/macOS/Linux.
- Não depender de nenhum recurso externo em runtime (nada de CDN, Google Fonts, APIs externas): precisa funcionar na LAN sem internet. Inclua fontes e assets localmente.
- As cartas devem ser desenhadas em SVG/CSS próprios (naipes ♣ ♥ ♠ ♦, valores, visual bonito), sem imagens com copyright.

## 2. ARQUITETURA (importante)

- O SERVIDOR é a única fonte da verdade. Toda regra e validação de jogada roda no servidor. O cliente só envia intenções ("jogar carta X", "pedir truco", "aceitar", "correr", "aumentar").
- Informação escondida: o servidor NUNCA envia ao cliente as cartas dos outros jogadores (exceto quando a regra permitir, como na mão de onze/dez). Cada jogador recebe apenas a sua mão.
- Separe o motor de regras (pacote puro, sem dependência de rede/UI, em `/engine`) do resto. Ele deve ser uma máquina de estados determinística e totalmente testável.
- Escreva testes automatizados (Vitest) cobrindo: ordem das cartas, manilhas, empates (embuchada), escada de apostas, mão de onze/dez, mão de ferro, fim de partida, e todas as combinações de modo (1x1, 2x2, 3x3) × variante (Paulista, Mineiro).
- Os testes devem passar com `npm test`.

## 3. SALAS E MODOS

- Tela inicial: o jogador digita apelido (salvo em localStorage), e pode "Criar sala" ou "Entrar com código" (código de 4 a 5 letras). Também mostrar lista de salas abertas na rede.
- Ao criar a sala, o anfitrião escolhe:
  - Variante: Truco Paulista ou Truco Mineiro.
  - Formato: 1x1 (2 jogadores), 2x2 (4 jogadores) ou 3x3 (6 jogadores).
  - Pontos para ganhar a partida (padrão 12).
  - Tempo por jogada (opcional: sem limite / 30s / 60s).
  - Opções de regra da casa (ver seção 7).
- Lobby: assentos dispostos em volta de uma mesa. Os times se alternam na mesa (A, B, A, B...), de modo que parceiros ficam sentados em posições alternadas e adversários se intercalam, como no truco real. Jogadores escolhem assento e o anfitrião pode trocar/expulsar. Assentos vazios podem ser preenchidos por BOTS (IA simples que joga de forma razoável: avalia força da mão, blefa de vez em quando, aceita/corre/aumenta com base na mão).
- Anfitrião inicia a partida quando todos os assentos estiverem ocupados (humanos ou bots).
- Reconexão: se um jogador cair ou der F5, ele volta ao mesmo assento usando um token salvo em localStorage. Enquanto ele estiver desconectado, o jogo pausa por até 60s e depois um bot assume temporariamente.
- Chat da sala + reações rápidas (emojis e frases tipo "Truco!", "Vamos que vamos!", "Corre!"), visíveis para todos.
- Placar do jogo, histórico da mão (quem ganhou cada rodada) e log de eventos.

## 4. REGRAS COMUNS A AMBAS AS VARIANTES

- Baralho de 40 cartas: A, 2, 3, 4, 5, 6, 7, Q, J, K dos 4 naipes (sem 8, 9, 10 e sem coringas).
- Cada jogador recebe 3 cartas por mão. Cada mão é disputada em até 3 rodadas (vazas); vence a mão quem ganhar 2 rodadas.
- A partida é jogada em pontos (padrão 12). Ganha a partida o time que chegar primeiro ao total de pontos configurado.
- Ordem de jogo: sentido horário. O "mão" (quem joga primeiro) rotaciona a cada mão. Quem vence uma rodada começa a seguinte. A cada rodada, todos os jogadores jogam uma carta; a mais forte vence a rodada para o time dela.
- Empate de cartas de mesma força ("embuchada"/"empachada"): a rodada empata. Regras de desempate da mão:
  - Empate na 1ª rodada: quem vencer a 2ª rodada ganha a mão. Se a 2ª também empatar, a 3ª decide.
  - 1ª rodada vencida por um time e 2ª empatada: o time que venceu a 1ª ganha a mão.
  - Vitória na 1ª, derrota na 2ª: a 3ª decide. Se a 3ª empatar, vence quem ganhou a 1ª.
  - Se as 3 rodadas empatarem: ninguém pontua e a mão é anulada (configurável nas regras da casa).
- TRUCO (apostas): em qualquer momento da sua vez, um jogador pode pedir truco, aumentando o valor da mão. O time adversário responde: ACEITAR, CORRER (fugir; o time que pediu leva os pontos da aposta anterior) ou AUMENTAR (re-aumentar, passando a bola). Só pode aumentar o time que NÃO fez o último aumento. Cada pedido exibe uma animação grande na tela ("TRUCO!", "SEIS!", "NOVE!", "DOZE!"), com som opcional.
- Em 2x2 e 3x3, os parceiros NÃO podem combinar jogadas pelo chat durante a mão. Ofereça (opcional, ligável nas regras da casa) o bloqueio do chat de equipe durante a mão, permitindo apenas reações rápidas padronizadas.
- Resposta ao truco em equipe (2x2/3x3): por padrão, qualquer jogador do time adversário pode responder (o primeiro a clicar; mostre botões de resposta para todos do time, e o servidor aceita a primeira resposta válida). Opcional: modo "só quem está na vez responde".

## 5. VARIANTE: TRUCO PAULISTA

- Manilha variável: a cada mão, vira-se uma carta do baralho (o "vira", visível na mesa). A manilha é a carta de valor imediatamente superior ao vira na ordem: 4 → 5 → 6 → 7 → Q → J → K → A → 2 → 3 → (volta ao 4).
- Ordem de força (da maior para a menor): Manilhas (Zap/paus > Copas > Espadilha/espadas > Pica-fumo/ouros) > 3 > 2 > A > K > J > Q > 7 > 6 > 5 > 4. (O valor que virou manilha sai da posição normal.)
- Valor da mão: começa em 1 ponto. Escada: Truco = 3, Seis = 6, Nove = 9, Doze = 12.
- Se um time corre, o time que pediu leva o valor anterior à aposta recusada (ex.: recusa truco → 1 ponto; recusa seis → 3 pontos).
- MÃO DE ONZE: quando um time chega a 11 pontos (e o outro não), esse time vê suas cartas (e, em 2x2/3x3, a mão do parceiro, conforme regra da casa) e decide jogar a mão valendo 3 pontos ou correr (dando 1 ponto ao adversário). Nessa mão não é possível pedir truco. Se ambos tiverem 11, é MÃO DE FERRO.
- MÃO DE FERRO (11x11): ninguém vê as cartas (jogam-se às cegas, cartas viradas para baixo), sem truco, valendo a partida.
- Cartas encobertas: nas rodadas 2 e 3 o jogador pode optar por jogar a carta virada para baixo, configurável como regra da casa (ligada/desligada).

## 6. VARIANTE: TRUCO MINEIRO

- Manilhas FIXAS (sem vira). Ordem de força (da maior para a menor):
  1. 4 de paus (Zap)
  2. 7 de copas (Copeta)
  3. A de espadas (Espadilha)
  4. 7 de ouros (Pica-fumo)
  5. 3 (de qualquer naipe)
  6. 2 (qualquer naipe)
  7. A (copas e ouros)
  8. K
  9. J
  10. Q
  11. 7 (espadas e paus)
  12. 6
  13. 5
  14. 4 (copas, ouros e espadas)
- Cartas de mesmo nível empatam (ex.: os quatro 3, os dois K).
- Escada de apostas CONFIGURÁVEL em um arquivo `rules.mineiro.ts`, com padrão `[2, 4, 10, 12]` (mão normal = 2, Truco = 4, Seis = 10, Doze = 12). Deixe um comentário no código e no README explicando como alterar a escada, pois existem variações regionais.
- Mão de dez: quando um time chega a 10 pontos, ele vê as cartas e decide jogar a mão valendo mais pontos ou correr, nos mesmos moldes da mão de onze do Paulista. Implemente como configurável (`maoEspecialNoPontoN`).
- Documente claramente no README todas as regras do Mineiro implementadas e as suposições feitas.

## 7. REGRAS DA CASA (checkboxes na criação da sala)

- Permitir carta encoberta nas rodadas 2 e 3.
- Mão de ferro ligada/desligada.
- Resultado quando as 3 rodadas empatam: "ninguém pontua" ou "ganha quem foi o mão".
- Truco respondido por qualquer jogador do time ou somente por quem está na vez.
- Chat de equipe bloqueado durante a mão (para evitar combinação de jogadas).
- Mostrar a mão do parceiro na mão de onze/dez.
- Modo treino com bots (sem pontuação).

## 8. DESIGN E UX (muito importante: quero algo moderno e atraente)

- Visual premium e moderno: tema escuro com feltro verde-esmeralda da mesa em gradiente sutil, bordas arredondadas, glassmorphism nos painéis, sombras suaves, paleta coesa e tipografia elegante (use uma fonte local, por exemplo Inter + uma fonte display para os títulos e para o "TRUCO!").
- A mesa é redonda/oval, com os jogadores dispostos ao redor e o jogador local sempre embaixo, independente do assento. Avatares gerados (iniciais coloridas ou emojis) e destaque de equipe por cor (Time A azul, Time B vermelho).
- Cartas realistas e bonitas, com animações: distribuir cartas (embaralhar e dar), levantar a carta ao passar o mouse, arrastar/clicar para jogar com animação de deslize até o centro da mesa, recolher as cartas ao final de cada rodada indo para o time vencedor, revelar a vira com flip 3D.
- Efeitos de impacto: tremor de tela e texto gigante animado ao pedir TRUCO/SEIS/NOVE/DOZE; confete ao ganhar a partida; destaque dramático na manilha/zap.
- Efeitos sonoros e música opcional, gerados com a Web Audio API (sem arquivos externos), com botão de mute e controle de volume.
- Indicador claro de quem está na vez, cronômetro circular se houver limite de tempo, placar sempre visível, ícone do valor atual da mão.
- Botões de ação contextuais e grandes: [TRUCO!] / [ACEITO] / [CORRO] / [SEIS!]..., mostrando apenas ações válidas no momento.
- Totalmente responsivo: precisa ser jogável com conforto no celular (layout vertical) e no desktop. Os amigos vão entrar pelo celular, então priorize o toque (botões grandes, sem hover obrigatório).
- Acessibilidade básica: contraste adequado, labels, suporte a teclado no desktop (1/2/3 para jogar cartas, T para truco).
- Telas: Início, Lobby, Mesa de jogo, Fim de partida (resumo, placar e botão "Revanche").
- Aba/modal "Como jogar" com as regras das duas variantes, e botão de ajuda dentro da sala.

## 9. QUALIDADE E ENTREGA

- Código limpo, tipado e organizado (client/, server/, engine/, shared/). Compartilhe os tipos de mensagens do socket entre cliente e servidor.
- Trate casos de borda: jogador sai no meio da mão, host sai (passa o host adiante), duas pessoas clicando ao mesmo tempo, mensagens inválidas, tentativa de trapaça (jogada fora da vez ou carta que o jogador não possui deve ser rejeitada pelo servidor).
- README com: pré-requisitos, como instalar e rodar, como descobrir o meu IP, como liberar o firewall, como jogar, resumo das regras e como ajustar as regras configuráveis.
- Ao finalizar, rode os testes, o build e uma partida simulada ponta a ponta (bots contra bots em todas as variantes e modos, ex.: script `npm run simulate`) para confirmar que não há travamentos.
- Antes de codar, apresente um plano curto (arquitetura, estrutura de pastas e máquina de estados da mão). Depois implemente tudo em etapas:
  1. Motor de regras + testes
  2. Servidor/salas
  3. UI e animações
  4. Bots
  5. Polimento e README
