// Pixel comparison for visual regression checks. Pure: works on raw BGRA/RGBA buffers of equal size.

export interface DiffResult {
  sameSize: boolean;
  changed: number;
  total: number;
  /** 0–100. */
  percent: number;
  /** The current image with changed pixels tinted red (same channel order as the input). */
  overlay: Buffer | null;
}

export function compareBitmaps(baseline: Buffer, current: Buffer, width: number, height: number, threshold = 24): DiffResult {
  const total = width * height;
  if (baseline.length !== current.length || baseline.length !== total * 4) return { sameSize: false, changed: total, total, percent: 100, overlay: null };
  const overlay = Buffer.from(current);
  let changed = 0;
  for (let i = 0; i < baseline.length; i += 4) {
    const d = Math.max(Math.abs(baseline[i]! - current[i]!), Math.abs(baseline[i + 1]! - current[i + 1]!), Math.abs(baseline[i + 2]! - current[i + 2]!));
    if (d > threshold) {
      changed++;
      // Works for BGRA and RGBA alike: set the red-ish channel pair, dim the rest.
      overlay[i] = Math.round(current[i]! * 0.3);
      overlay[i + 1] = Math.round(current[i + 1]! * 0.3);
      overlay[i + 2] = 255;
    }
  }
  return { sameSize: true, changed, total, percent: Math.round((changed / total) * 10000) / 100, overlay };
}
