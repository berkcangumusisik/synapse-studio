#!/bin/zsh
# Spike: Android emulator recording via `adb shell screenrecord` (H.264 MP4), two segments joined.
# Usage: record-segments.sh <outdir>
set -e; setopt null_glob
OUT=$1; mkdir -p $OUT; rm -f $OUT/*.mp4 $OUT/list.txt
adb wait-for-device
until [[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; do sleep 2; done
seg() { adb shell screenrecord --time-limit $2 /sdcard/$1.mp4; adb pull -q /sdcard/$1.mp4 $OUT/$1.mp4; adb shell rm /sdcard/$1.mp4; }
adb shell cmd uimode night no
seg seg1 3
adb shell cmd uimode night yes; sleep 2      # change while "paused"
seg seg2 3
adb shell cmd uimode night no
for f in $OUT/seg*.mp4; do echo "file '$f'" >> $OUT/list.txt; done
ffmpeg -v error -y -f concat -safe 0 -i $OUT/list.txt -c:v h264_videotoolbox -profile:v high -b:v 6M \
  -pix_fmt yuv420p -r 30 -movflags +faststart -an $OUT/joined.mp4
for f in $OUT/seg1.mp4 $OUT/seg2.mp4 $OUT/joined.mp4; do
  ffprobe -v error -show_entries stream=codec_name,profile,width,height:format=duration -of compact $f | tr '\n' ' '; echo " <- ${f:t}"; done
for t in 1.0 4.0; do ffmpeg -v quiet -ss $t -i $OUT/joined.mp4 -frames:v 1 -vf scale=1:1 -f rawvideo -pix_fmt gray - | od -An -tu1 | tr -d ' ' | xargs echo "t=$t luma:"; done
