import { describe, expect, it } from 'vitest';
import { compareBitmaps } from '../../src/main/visual-diff';

describe('visual diff', () => {
  it('counts changed pixels above the threshold and marks them', () => {
    const w = 10;
    const h = 10;
    const a = Buffer.alloc(w * h * 4, 200);
    const b = Buffer.from(a);
    for (let i = 0; i < 10; i++) b[i * 4] = 0; // 10 pixels changed strongly
    b[44] = 190; // below threshold
    const r = compareBitmaps(a, b, w, h);
    expect(r).toMatchObject({ sameSize: true, changed: 10, total: 100, percent: 10 });
    expect(r.overlay![2]).toBe(255);
    expect(compareBitmaps(a, Buffer.alloc(8), w, h).sameSize).toBe(false);
    expect(compareBitmaps(a, Buffer.from(a), w, h).percent).toBe(0);
  });
});
