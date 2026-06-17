export function parseCompactCount(value: string | number | null | undefined): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const raw = `${value ?? ""}`.trim().toUpperCase();
  if (!raw) return 0;
  const match = raw.match(/^(-?\d+(?:\.\d+)?)([KMB])?$/);
  if (!match) {
    const numeric = Number(raw.replace(/[^\d.-]/g, ""));
    return Number.isFinite(numeric) ? numeric : 0;
  }
  const amount = Number(match[1]);
  const suffix = match[2];
  const multiplier = suffix === "B" ? 1_000_000_000 : suffix === "M" ? 1_000_000 : suffix === "K" ? 1_000 : 1;
  return Math.round(amount * multiplier);
}

export function formatCompactCount(value: number): string {
  const absValue = Math.abs(value);
  if (absValue < 1000) return `${Math.round(value)}`;
  const units = [
    { threshold: 1_000_000_000, suffix: "B" },
    { threshold: 1_000_000, suffix: "M" },
    { threshold: 1_000, suffix: "K" },
  ] as const;
  for (const unit of units) {
    if (absValue >= unit.threshold) {
      const compact = value / unit.threshold;
      const digits = Math.abs(compact) >= 10 ? 0 : 1;
      const rounded = Number(compact.toFixed(digits));
      return `${rounded}${unit.suffix}`;
    }
  }
  return `${Math.round(value)}`;
}
