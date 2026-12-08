export function estimateGenerationProgress(
  elapsedMilliseconds: number,
  options: { startPercent: number; maxPercent: number; estimatedDurationMs: number },
): number {
  const { startPercent, maxPercent, estimatedDurationMs } = options;
  if (!Number.isFinite(elapsedMilliseconds) || !Number.isFinite(estimatedDurationMs) || estimatedDurationMs <= 0) return startPercent;
  const span = Math.max(0, maxPercent - startPercent);
  const ratio = Math.max(0, Math.min(1, elapsedMilliseconds / estimatedDurationMs));
  return Math.min(maxPercent, Math.floor(startPercent + span * ratio));
}

export function clampInFlightProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(99, Math.floor(value)));
}
