import type { ComponentType } from "react";
import { defaultRules, type Config } from "../../../games/truco/engine/game";
import type { RoomSummary, View } from "../../../shared/protocol";
import { BlackjackCover, CachetaCover, FpsCover, PokerCover, TrucoCover } from "../hub/covers";

/**
 * Catálogo dos jogos da hub. Tudo que antes vivia em ternários espalhados pelo App
 * (nome, nº de jogadores, rótulos de sala, quem pode começar, ajuda) sai daqui.
 * O servidor continua sendo a fonte da validação: as opções abaixo só espelham o que ele aceita.
 */
export type RoomGameId = NonNullable<Config["gameType"]>;
export type GameId = RoomGameId | "fps";

export type PlayerOption = { value: number; label: string };
export type GameHelp = {
  title: string;
  intro: string;
  columns: { title: string; text: string }[];
  controls: string;
};

type BaseEntry = {
  id: GameId;
  name: string;
  tagline: string;
  category: "Cartas" | "Ação";
  /** Cor de destaque do card na hub. */
  accent: string;
  players: { min: number; max: number; note?: string };
  Cover: ComponentType;
  help: GameHelp;
};

export type RoomGameEntry = BaseEntry & {
  id: RoomGameId;
  transport: "rooms";
  players: BaseEntry["players"] & { options: PlayerOption[] };
  defaultConfig: () => Config;
  /** Rótulo da sala na lista "Salas abertas". */
  roomLabel: (room: RoomSummary) => string;
  /** Nome da variante mostrado no lobby. */
  variantLabel: (config: Config) => string;
  formatLabel: (config: Config) => string;
  /** Regra mínima para o anfitrião começar (o servidor confere de novo). */
  canStart: (view: View) => boolean;
};

export type FpsGameEntry = BaseEntry & { id: "fps"; transport: "fps" };
export type GameEntry = RoomGameEntry | FpsGameEntry;

const truco = (variant: Config["variant"]) => (variant === "paulista" ? "Paulista" : "Mineiro");
const teams = (seats: number) => `${seats / 2}x${seats / 2}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const countOptions = (from: number, to: number): PlayerOption[] =>
  range(from, to).map((value) => ({ value, label: value === 1 ? "1 jogador" : `${value} jogadores` }));
const seated = (view: View) => view.players.filter(Boolean).length;

/** Campos comuns: o servidor exige variante, tempo e regras válidos em qualquer jogo. */
const baseConfig = (): Config => ({
  gameType: "truco",
  variant: "paulista",
  seats: 4,
  target: 12,
  turnSeconds: 0,
  rules: defaultRules("paulista"),
  poker: { startingStack: 10000, smallBlind: 50, bigBlind: 100, levelMinutes: 10 },
  blackjack: { startingStack: 10000, minBet: 10, maxBet: 1000 },
});

export const GAMES: GameEntry[] = [
  {
    id: "truco",
    name: "Truco",
    tagline: "Paulista ou mineiro, em times de 1 a 3 jogadores.",
    category: "Cartas",
    accent: "#f4bf59",
    players: {
      min: 2,
      max: 6,
      options: [
        { value: 2, label: "1x1 · 2 jogadores" },
        { value: 4, label: "2x2 · 4 jogadores" },
        { value: 6, label: "3x3 · 6 jogadores" },
      ],
    },
    Cover: TrucoCover,
    transport: "rooms",
    defaultConfig: baseConfig,
    roomLabel: (room) => `Truco ${truco(room.variant)} · ${teams(room.seats)}`,
    variantLabel: (config) => `Truco ${truco(config.variant)}`,
    formatLabel: (config) => teams(config.seats),
    canStart: (view) => new Set(view.players.flatMap((player, seat) => (player ? [seat % 2] : []))).size >= 2,
    help: {
      title: "Como jogar Truco",
      intro:
        "Cada jogador recebe 3 cartas. Uma rodada termina quando todos jogam uma carta. O time que vencer duas rodadas ganha a mão. Em empate, a primeira rodada vencida tem vantagem; três empates anulam a mão, salvo regra da casa.",
      columns: [
        {
          title: "Truco Paulista",
          text: "A carta virada define a manilha: o valor seguinte é o mais forte. Entre as manilhas: paus, copas, espadas e ouros. Aposta: 1 → 3 → 6 → 9 → 12. Aos 11 pontos, há decisão de jogar ou correr. Em 11 a 11, mão de ferro.",
        },
        {
          title: "Truco Mineiro",
          text: "Manilhas fixas: 4♣, 7♥, A♠, 7♦. Aposta padrão: 2 → 4 → 10 → 12. Aos 10 pontos, há mão especial. A escada pode variar por região e é configurável no servidor.",
        },
      ],
      controls: "teclas 1, 2 e 3 jogam cartas; T pede truco.",
    },
  },
  {
    id: "poker",
    name: "Poker",
    tagline: "Torneio de Texas Hold’em com blinds que sobem.",
    category: "Cartas",
    accent: "#ef6f7c",
    players: { min: 2, max: 9, options: countOptions(2, 9) },
    Cover: PokerCover,
    transport: "rooms",
    defaultConfig: () => ({ ...baseConfig(), gameType: "poker", seats: 4 }),
    roomLabel: () => "Poker · Texas Hold’em",
    variantLabel: () => "Texas Hold’em",
    formatLabel: (config) => `${config.seats} lugares`,
    canStart: (view) => seated(view) >= 2,
    help: {
      title: "Como jogar Texas Hold’em",
      intro:
        "Cada jogador recebe duas cartas fechadas. A mesa abre o flop (três cartas), o turn e o river. Em cada etapa, os jogadores ativos podem desistir, passar, pagar, aumentar ou ir all-in. A melhor combinação de cinco cartas entre as suas duas e as cinco comunitárias vence o pote.",
      columns: [
        {
          title: "Ordem das apostas",
          text: "Pré-flop, começa o jogador à esquerda do big blind. Depois do flop, começa o primeiro jogador ativo à esquerda do botão. No mano a mano, o botão é o small blind, age primeiro pré-flop e por último nas próximas etapas.",
        },
        {
          title: "Mãos e torneio",
          text: "Da mais forte para a mais fraca: straight flush, quadra, full house, flush, sequência, trinca, dois pares, par e carta alta. Empates dividem o pote. Todos começam com fichas iguais; os blinds sobem e não há recompras.",
        },
      ],
      controls: "use os botões de ação para apostar.",
    },
  },
  {
    id: "blackjack",
    name: "Blackjack",
    tagline: "Vinte e um contra o dealer. Blackjack paga 3:2.",
    category: "Cartas",
    accent: "#5fb8e6",
    players: { min: 1, max: 7, options: countOptions(1, 7) },
    Cover: BlackjackCover,
    transport: "rooms",
    defaultConfig: () => ({ ...baseConfig(), gameType: "blackjack", seats: 1 }),
    roomLabel: () => "Blackjack · 21",
    variantLabel: () => "Blackjack",
    formatLabel: (config) => `${config.seats} lugares`,
    canStart: (view) => seated(view) >= 1,
    help: {
      title: "Como jogar Blackjack",
      intro:
        "Faça uma aposta antes da distribuição. Seu objetivo é vencer o dealer sem ultrapassar 21. Ás vale 1 ou 11; figuras valem 10. Todos recebem duas cartas; a segunda carta do dealer fica escondida até o fim.",
      columns: [
        {
          title: "Suas decisões",
          text: "Pedir compra uma carta; parar encerra sua mão. Dobrar acrescenta uma aposta igual e dá uma carta final. Dividir um par cria duas mãos com apostas iguais. Também há seguro quando o dealer mostra Ás e rendição na primeira decisão.",
        },
        {
          title: "Pagamentos",
          text: "Vitória comum paga 1:1, blackjack natural paga 3:2 e empate devolve a aposta. O dealer para no 17. Você tem 60 segundos para apostar ou agir e pode recarregar fichas grátis entre rodadas se o saldo ficar abaixo da aposta mínima.",
        },
      ],
      controls: "use os botões da barra para apostar e agir.",
    },
  },
  {
    id: "cacheta",
    name: "Cacheta",
    tagline: "Nove cartas, curinga pela vira: forme os jogos e bata.",
    category: "Cartas",
    accent: "#a993f0",
    players: { min: 2, max: 5, options: countOptions(2, 5) },
    Cover: CachetaCover,
    transport: "rooms",
    defaultConfig: () => ({ ...baseConfig(), gameType: "cacheta", seats: 4 }),
    roomLabel: () => "Cacheta",
    variantLabel: () => "Cacheta",
    formatLabel: (config) => `${config.seats} lugares`,
    canStart: (view) => seated(view) >= 2,
    help: {
      title: "Como jogar Cacheta",
      intro:
        "Cada jogador recebe nove cartas. Na sua vez, compre do monte ou do topo do descarte; depois escolha uma carta para descartar. Organize sua mão em trincas de valores iguais e naipes diferentes ou sequências do mesmo naipe.",
      columns: [
        {
          title: "Curinga pela vira",
          text: "O valor seguinte à vira, nos dois naipes da mesma cor, substitui qualquer carta. É permitido usar vários curingas no mesmo jogo, desde que haja uma carta natural.",
        },
        {
          title: "Como vencer",
          text: "Após comprar, selecione a carta que sobrará e toque em Bater. Se as outras nove cartas formarem jogos válidos, você vence a partida. Não há vidas nem fichas.",
        },
      ],
      controls: "toque nas cartas para selecioná-las; arraste ou use as setas para organizar a mão.",
    },
  },
  {
    id: "fps",
    name: "Arena FPS",
    tagline: "Tiro em primeira pessoa, CT contra TR, com bots.",
    category: "Ação",
    accent: "#7dff9b",
    players: { min: 1, max: 10, note: "com bots" },
    Cover: FpsCover,
    transport: "fps",
    help: {
      title: "Como jogar a Arena FPS",
      intro:
        "Crie uma sala, escolha o mapa e complete os times com bots. Cada partida tem tempo ou limite de abates; o time com mais abates vence.",
      columns: [
        {
          title: "Movimento",
          text: "WASD anda, espaço pula, Ctrl agacha e Shift anda em silêncio. Clique na arena para capturar o mouse.",
        },
        {
          title: "Combate",
          text: "Botão esquerdo atira, R recarrega e 1, 2 e 3 trocam de arma. Segure Tab para ver o placar.",
        },
      ],
      controls: "teclado e mouse; Esc libera o cursor.",
    },
  },
];

export const ROOM_GAMES = GAMES.filter((game): game is RoomGameEntry => game.transport === "rooms");

export function gameEntry(id: "fps"): FpsGameEntry;
export function gameEntry(id: RoomGameId | undefined): RoomGameEntry;
export function gameEntry(id: GameId | undefined): GameEntry;
export function gameEntry(id: GameId | undefined): GameEntry {
  return GAMES.find((game) => game.id === (id ?? "truco")) ?? GAMES[0];
}

export const playersLabel = (game: GameEntry) =>
  `${game.players.min === game.players.max ? game.players.max : `${game.players.min} a ${game.players.max}`} ${game.players.max === 1 ? "jogador" : "jogadores"}${game.players.note ? ` · ${game.players.note}` : ""}`;
