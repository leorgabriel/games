/**
 * Preferências salvas no navegador. As chaves passaram de "truco-*" para "games-*";
 * as antigas continuam sendo lidas para não perder o apelido nem o token de reconexão.
 */
type Key = "name" | "token" | "mute";

export function readStored(key: Key): string | null {
  try {
    const value = localStorage.getItem(`games-${key}`);
    if (value !== null) return value;
    const legacy = localStorage.getItem(`truco-${key}`);
    if (legacy !== null) localStorage.setItem(`games-${key}`, legacy);
    return legacy;
  } catch {
    return null;
  }
}

export function writeStored(key: Key, value: string) {
  try {
    localStorage.setItem(`games-${key}`, value);
  } catch {
    /* armazenamento desativado */
  }
}
