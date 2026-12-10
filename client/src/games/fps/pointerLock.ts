/**
 * Captura o mouse. Com `raw`, pede o movimento sem a aceleração do sistema (como o
 * `m_rawinput 1` do CS); se o navegador não suportar, cai na captura comum.
 */
export async function lockPointer(target: HTMLElement, raw: boolean): Promise<void> {
  if (raw) {
    try { await target.requestPointerLock({ unadjustedMovement: true }); return; } catch { /* sem suporte: tenta a comum */ }
  }
  try { await target.requestPointerLock(); } catch { /* recusado (ex.: pedido logo após soltar); o painel de captura continua na tela */ }
}
