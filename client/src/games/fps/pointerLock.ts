/**
 * Captura o mouse. Com `raw`, pede o movimento sem a aceleração do sistema (como o
 * `m_rawinput 1` do CS); se o navegador não suportar, cai na captura comum.
 */
export async function lockPointer(target: HTMLElement, raw: boolean): Promise<void> {
  lockKeyboard();
  if (raw) {
    try { await target.requestPointerLock({ unadjustedMovement: true }); return; } catch { /* sem suporte: tenta a comum */ }
  }
  try { await target.requestPointerLock(); } catch { /* recusado (ex.: pedido logo após soltar); o painel de captura continua na tela */ }
}

/**
 * Ctrl+W (agachar andando) fecha a aba no Chrome e a página não consegue impedir com
 * preventDefault. O Keyboard Lock API captura esses atalhos, mas só vale em tela cheia;
 * fora dela o aviso de "sair da página?" do FpsApp segura o fechamento acidental.
 */
function lockKeyboard(): void {
  const keyboard = (navigator as Navigator & { keyboard?: { lock?: (codes?: string[]) => Promise<void> } }).keyboard;
  if (!keyboard?.lock || !document.fullscreenElement) return;
  keyboard.lock(["KeyW", "KeyA", "KeyS", "KeyD", "KeyR", "KeyT", "KeyN", "KeyQ", "Tab", "Escape"]).catch(() => { /* sem suporte */ });
}
