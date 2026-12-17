export const PALETTES = [
  { id: 'blue', name: 'Синяя', colors: ["#1f7ae0", "#35c3f3", "#a8ecff"] },
  { id: 'turquoise', name: 'Бирюзовая', colors: ["#0fa3b1", "#3ee6c4", "#b8fff0"] },
  { id: 'emerald', name: 'Изумрудная', colors: ["#1fa85c", "#7be36a", "#e0ff9a"] },
  { id: 'violet', name: 'Фиолетовая', colors: ["#6c5cff", "#b36bff", "#ffb3f0"] },
  { id: 'sunset', name: 'Закат', colors: ["#ff4f7b", "#ff8a3d", "#ffd65c"] },
  { id: 'raspberry', name: 'Малиновая', colors: ["#e0287d", "#ff6fae", "#ffc4e1"] },
] as const;

export type PaletteId = (typeof PALETTES)[number]['id'];

export function readPalette(): PaletteId {
  const saved = localStorage.getItem('kgk_palette');
  return PALETTES.find((p) => p.id === saved)?.id ?? 'blue';
}
