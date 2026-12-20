import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Recorder, probe, transcodeArgs } from '../../src/main/recorder';

describe('transcode arguments', () => {
  it('produce phone-compatible H.264 without audio and with even dimensions', () => {
    const args = transcodeArgs(['in.webm'], 'out.mp4', { trimStart: 1.5, trimEnd: 9 });
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-an', '-movflags', '+faststart', '-ss', '1.500', '-to', '9.000']));
    expect(args.join(' ')).toContain('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  });
});

describe('segment join', () => {
  it('joins pause/resume segments of different formats and trims into one portrait MP4', { timeout: 120000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'synapse-rec-'));
    const a = join(dir, 'segment-1.mov');
    const b = join(dir, 'segment-2.webm');
    // Portrait test footage: 3 s red-ish (H.264 .mov like simctl) and 2 s blue-ish (VP9 .webm like the emulator).
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0xcc3333:s=390x844:d=3', '-c:v', 'h264_videotoolbox', a]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x3333cc:s=390x844:d=2', '-c:v', 'libvpx-vp9', '-b:v', '1M', b]);
    const recorder = new Recorder(() => join(dir, 'recordings'));
    const out = await recorder.join([a, b], dir, { trimStart: 0.5 });
    const info = await probe((await recorder.findFfmpeg())!, out, await recorder.env());
    expect(info).toMatchObject({ codec: 'h264', width: 390, height: 844 });
    expect(info!.duration).toBeGreaterThan(4.2);
    expect(info!.duration).toBeLessThan(4.8);
    recorder.discard(join(dir, 'recordings', 'x', 'y.mp4'));
    expect(existsSync(dir)).toBe(true); // discard never leaves the app's recordings folder
    rmSync(dir, { recursive: true, force: true });
  });
});
