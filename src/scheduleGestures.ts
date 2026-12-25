/** Presentation only: one deliberate horizontal gesture moves one available date. */
export function swipeStep(dx: number, dy: number, width: number, durationMs: number): -1 | 0 | 1 {
  const x = Math.abs(dx), y = Math.abs(dy);
  const threshold = Math.max(48, Math.min(88, width * .15));
  if (durationMs < 0 || durationMs > 1100 || x < threshold || x < y * 1.65) return 0;
  return dx < 0 ? 1 : -1;
}

export function neighbour(dates: readonly string[], selected: string, delta: number): string | undefined {
  const index = dates.indexOf(selected);
  return index < 0 || !Number.isInteger(delta) ? undefined : dates[index + delta];
}
