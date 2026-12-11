// Each take is recorded separately. Keep the mapping shared with the sample builder.
export const GRAND = [3, 5, 7, 10]
export const UPRIGHT = [1, 2, 3]
export const PLUCKS = 3

// Two string positions for fingerstyle wherever the ranges overlap, then light and firm pick.
export function variants(inst: string, base: number, take: number) {
  if (inst === 'bass') return PLUCKS
  return inst === 'guitar' && base >= 45 && take === 1 ? 2 : 1
}

export function takes(inst: string, base: number) {
  if (inst === 'guitar') return base >= 45 ? [1, 2, 3, 4] : [1, 3, 4]
  if (inst === 'piano') return GRAND
  if (inst === 'bass') return UPRIGHT.flatMap(layer => Array.from({ length: PLUCKS }, (_, i) => layer * 10 + i + 1))
  return [0]
}

export function sampleId(inst: string, base: number, take: number) {
  return `${inst}/${base}${take ? '-' + take : ''}`
}

// Swing comping mostly lives between 0.3 and 0.5. Reserve the bright hammer for accents.
export function firstTake(inst: string, velocity: number) {
  if (inst === 'guitar') return velocity < 0.62 ? 1 : velocity < 0.82 ? 3 : 4
  if (inst === 'piano') return GRAND[velocity < 0.35 ? 0 : velocity < 0.44 ? 1 : velocity < 0.56 ? 2 : 3]
  if (inst === 'bass') return UPRIGHT[velocity < 0.65 ? 0 : velocity < 0.85 ? 1 : 2] * 10 + 1
  return 0
}
