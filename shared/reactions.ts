// Lista única de reações rápidas. Cliente e servidor importam daqui para que os
// botões enviados e a validação do servidor nunca saiam de sincronia.
export const REACTION_EMOJI = ["👍", "🔥", "😎"] as const;
export const REACTION_PHRASES = ["Truco!", "Vamos que vamos!", "Corre!"] as const;
export const ALLOWED_REACTIONS: readonly string[] = [...REACTION_EMOJI, ...REACTION_PHRASES];
