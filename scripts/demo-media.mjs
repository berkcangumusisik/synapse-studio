// Turns the recorded demo (docs/media/demo.webm) into an MP4 and a README-sized GIF with your own ffmpeg.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const run = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
run(['-i', 'docs/media/demo.webm', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '24', '-movflags', '+faststart', '-an', 'docs/media/demo.mp4']);
run(['-i', 'docs/media/demo.webm', '-vf', 'fps=10,scale=960:-1:flags=lanczos,palettegen=stats_mode=diff', 'docs/media/palette.png']);
run(['-i', 'docs/media/demo.webm', '-i', 'docs/media/palette.png', '-lavfi', 'fps=10,scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5', 'docs/media/demo.gif']);
rmSync('docs/media/palette.png');
rmSync('docs/media/demo.webm');
console.log('docs/media/demo.mp4 and demo.gif written');
