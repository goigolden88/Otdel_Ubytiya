// Лестницы путей: ступень считается с нуля, за последней — её же число.

export function stepGain(ladder: readonly number[], step: number): number {
  return ladder[Math.min(step, ladder.length - 1)] ?? 0;
}

export function ladderTotal(ladder: readonly number[], steps: number): number {
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += stepGain(ladder, i);
  return sum;
}
