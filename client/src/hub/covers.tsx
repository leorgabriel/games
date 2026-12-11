/**
 * Capas dos jogos da hub, desenhadas em SVG (o app roda só na rede local: nada de imagem
 * externa). Cada parte animada tem uma classe própria; o movimento fica no hub.css e só
 * acontece no hover do card, respeitando prefers-reduced-motion.
 */
type Suit = "♠" | "♥" | "♦" | "♣";
const red = (suit: Suit) => suit === "♥" || suit === "♦";

function SvgCard({ rank, suit, x, y, rotate = 0, className, glow = false }: { rank: string; suit: Suit; x: number; y: number; rotate?: number; className?: string; glow?: boolean }) {
  const color = red(suit) ? "#c8363c" : "#17221d";
  return (
    <g className={className} style={{ transformOrigin: `${x + 30}px ${y + 84}px`, transformBox: "view-box" }}>
      <g transform={`rotate(${rotate} ${x + 30} ${y + 84})`}>
        {glow && <rect x={x - 4} y={y - 4} width={68} height={92} rx={10} fill="none" stroke="#f4bf59" strokeWidth={3} opacity={0.9} />}
        <rect x={x} y={y} width={60} height={84} rx={7} fill="#fbf6ea" stroke="#00000030" />
        <text x={x + 7} y={y + 17} fill={color} fontSize={14} fontWeight={700} fontFamily="Space Grotesk, sans-serif">{rank}</text>
        <text x={x + 7} y={y + 30} fill={color} fontSize={11}>{suit}</text>
        <text x={x + 30} y={y + 56} fill={color} fontSize={30} textAnchor="middle">{suit}</text>
      </g>
    </g>
  );
}

function CardBack({ x, y, rotate = 0, className, color = "#9c2f35" }: { x: number; y: number; rotate?: number; className?: string; color?: string }) {
  return (
    <g className={className} style={{ transformOrigin: `${x + 30}px ${y + 84}px`, transformBox: "view-box" }}>
      <g transform={`rotate(${rotate} ${x + 30} ${y + 84})`}>
        <rect x={x} y={y} width={60} height={84} rx={7} fill="#fbf6ea" />
        <rect x={x + 4} y={y + 4} width={52} height={76} rx={5} fill={color} />
        <rect x={x + 9} y={y + 9} width={42} height={66} rx={3} fill="none" stroke="#ffffff55" strokeDasharray="3 3" />
        <text x={x + 30} y={y + 50} fill="#ffffffb0" fontSize={18} textAnchor="middle">◆</text>
      </g>
    </g>
  );
}

function Felt({ id, from, to }: { id: string; from: string; to: string }) {
  return (
    <defs>
      <radialGradient id={id} cx="50%" cy="38%" r="75%">
        <stop offset="0" stopColor={from} />
        <stop offset="1" stopColor={to} />
      </radialGradient>
      <pattern id={`${id}-grain`} width="6" height="6" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".6" fill="#ffffff" opacity=".05" />
        <circle cx="4" cy="4" r=".6" fill="#000000" opacity=".08" />
      </pattern>
    </defs>
  );
}

const frame = { viewBox: "0 0 320 190", preserveAspectRatio: "xMidYMid slice", role: "img" } as const;

export function TrucoCover() {
  return (
    <svg {...frame} aria-label="Cartas de truco com a manilha em destaque">
      <Felt id="truco-felt" from="#1c6b52" to="#082a20" />
      <rect width="320" height="190" fill="url(#truco-felt)" />
      <rect width="320" height="190" fill="url(#truco-felt-grain)" />
      <ellipse cx="160" cy="205" rx="190" ry="78" fill="none" stroke="#f4bf5940" strokeWidth="2" />
      <text x="24" y="40" fill="#f4bf5966" fontSize="13" fontWeight="700" letterSpacing="4" fontFamily="Space Grotesk, sans-serif">TRUCO!</text>
      <SvgCard className="cv-fan-l" rank="4" suit="♣" x={98} y={58} rotate={-18} glow />
      <SvgCard className="cv-fan-c" rank="7" suit="♥" x={130} y={44} rotate={0} />
      <SvgCard className="cv-fan-r" rank="A" suit="♠" x={162} y={58} rotate={18} />
      <CardBack className="cv-float" x={248} y={96} rotate={12} color="#0e3a2f" />
    </svg>
  );
}

function Chip({ cx, cy, color, className }: { cx: number; cy: number; color: string; className?: string }) {
  return (
    <g className={className}>
      {[0, 1, 2, 3].map((i) => (
        <g key={i} transform={`translate(0 ${-i * 6})`}>
          <ellipse cx={cx} cy={cy + 3} rx={19} ry={7} fill="#00000055" />
          <ellipse cx={cx} cy={cy} rx={19} ry={7} fill={color} stroke="#ffffffaa" strokeWidth={1.4} strokeDasharray="5 4" />
        </g>
      ))}
    </g>
  );
}

export function PokerCover() {
  return (
    <svg {...frame} aria-label="Fichas e um par de cartas de pôquer">
      <Felt id="poker-felt" from="#7a1f2b" to="#2a070d" />
      <rect width="320" height="190" fill="url(#poker-felt)" />
      <rect width="320" height="190" fill="url(#poker-felt-grain)" />
      <rect x="18" y="18" width="284" height="154" rx="77" fill="none" stroke="#f4bf5933" strokeWidth="2" />
      <Chip className="cv-chip-a" cx={70} cy={140} color="#1d5fa8" />
      <Chip className="cv-chip-b" cx={108} cy={150} color="#e9e2cf" />
      <Chip className="cv-chip-c" cx={248} cy={146} color="#1f7a4c" />
      <SvgCard className="cv-fan-l" rank="A" suit="♠" x={128} y={50} rotate={-10} />
      <SvgCard className="cv-fan-r" rank="K" suit="♠" x={160} y={54} rotate={10} />
    </svg>
  );
}

export function BlackjackCover() {
  return (
    <svg {...frame} aria-label="Mesa de blackjack com ás e rei somando 21">
      <Felt id="bj-felt" from="#145a7a" to="#051f2e" />
      <rect width="320" height="190" fill="url(#bj-felt)" />
      <rect width="320" height="190" fill="url(#bj-felt-grain)" />
      <path id="bj-arc" d="M30 40 Q160 120 290 40" fill="none" />
      <path d="M22 30 Q160 122 298 30" fill="none" stroke="#f4bf5955" strokeWidth="2" />
      <text fill="#f4bf59aa" fontSize="10" fontWeight="700" letterSpacing="2.4" fontFamily="Space Grotesk, sans-serif">
        <textPath href="#bj-arc" startOffset="50%" textAnchor="middle">BLACKJACK PAGA 3 PARA 2</textPath>
      </text>
      <SvgCard className="cv-fan-l" rank="A" suit="♦" x={110} y={86} rotate={-8} />
      <SvgCard className="cv-fan-r" rank="K" suit="♣" x={148} y={82} rotate={7} />
      <g className="cv-badge">
        <circle cx="244" cy="128" r="24" fill="#f4bf59" />
        <text x="244" y="136" textAnchor="middle" fontSize="22" fontWeight="700" fill="#1a1405" fontFamily="Space Grotesk, sans-serif">21</text>
      </g>
    </svg>
  );
}

export function CachetaCover() {
  const hand: [string, Suit][] = [["5", "♥"], ["6", "♥"], ["7", "♥"], ["Q", "♠"], ["Q", "♦"], ["Q", "♣"]];
  return (
    <svg {...frame} aria-label="Leque de cartas de cacheta com sequência e trinca">
      <Felt id="cacheta-felt" from="#4b3a86" to="#160f2e" />
      <rect width="320" height="190" fill="url(#cacheta-felt)" />
      <rect width="320" height="190" fill="url(#cacheta-felt-grain)" />
      <g className="cv-spread">
        {hand.map(([rank, suit], i) => (
          <SvgCard key={i} className={`cv-spread-${i}`} rank={rank} suit={suit} x={58 + i * 34} y={66} rotate={(i - 2.5) * 7} />
        ))}
      </g>
      <CardBack className="cv-float" x={20} y={20} rotate={-14} color="#4b3a86" />
    </svg>
  );
}

export function FpsCover() {
  return (
    <svg {...frame} aria-label="Arena no deserto vista pela mira">
      <defs>
        <linearGradient id="fps-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f3a052" />
          <stop offset=".55" stopColor="#f7cf8a" />
          <stop offset="1" stopColor="#c78a4d" />
        </linearGradient>
        <radialGradient id="fps-vignette" cx="50%" cy="50%" r="70%">
          <stop offset=".55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".55" />
        </radialGradient>
      </defs>
      <rect width="320" height="190" fill="url(#fps-sky)" />
      <circle cx="238" cy="58" r="22" fill="#fff3d0" opacity=".85" />
      <g className="cv-far">
        <path d="M0 118 L40 104 L90 112 L150 96 L210 108 L270 98 L320 110 L320 190 L0 190Z" fill="#b97a45" />
      </g>
      <g className="cv-near">
        <rect x="18" y="92" width="74" height="70" fill="#8d5a33" />
        <rect x="18" y="88" width="74" height="7" fill="#a86d40" />
        <rect x="40" y="118" width="22" height="44" fill="#4a2d18" />
        <rect x="228" y="84" width="94" height="80" fill="#7e4f2c" />
        <rect x="228" y="80" width="94" height="7" fill="#9b6239" />
        <rect x="250" y="100" width="16" height="16" fill="#3a2414" />
        <rect x="282" y="100" width="16" height="16" fill="#3a2414" />
        <rect x="118" y="126" width="30" height="30" fill="#6b4425" stroke="#4a2d18" strokeWidth="2" />
        <path d="M118 126 L148 156 M148 126 L118 156" stroke="#4a2d18" strokeWidth="2" />
        <rect x="0" y="160" width="320" height="30" fill="#a06a3e" />
      </g>
      <rect width="320" height="190" fill="url(#fps-vignette)" />
      <g className="cv-crosshair" stroke="#7dff9b" strokeWidth="2.2" strokeLinecap="round">
        <path d="M160 86 V96 M160 112 V122 M142 104 H152 M168 104 H178" />
        <circle cx="160" cy="104" r="1.6" fill="#7dff9b" stroke="none" />
      </g>
    </svg>
  );
}
