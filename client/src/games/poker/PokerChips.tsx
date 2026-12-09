export const money = (amount: number) => Math.max(0, amount).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
export function PokerChips({ amount = 0, small = false }: { amount?: number; small?: boolean }) {
  if (amount <= 0) return null;
  return <span className={`ps-chips ${small ? "small" : ""}`} aria-label={`${money(amount)} fichas`}><i /><i /><i /></span>;
}
