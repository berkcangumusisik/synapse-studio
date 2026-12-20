#!/bin/zsh
# Spike: simulate pause/resume on iOS Simulator by recording segments, then join them.
# Usage: record-segments.sh <udid> <outdir>
set -e; setopt null_glob
UDID=$1; OUT=$2; mkdir -p $OUT; rm -f $OUT/seg*.mov $OUT/joined.mp4 $OUT/list.txt
xcrun simctl bootstatus $UDID -b >/dev/null
rec() { # $1 = file, $2 = seconds
  xcrun simctl io $UDID recordVideo --codec=h264 --force $1 2>/dev/null & local pid=$!
  sleep $2; kill -INT $pid; wait $pid || true
}
xcrun simctl openurl $UDID "https://example.com" 2>/dev/null || true; sleep 3
rec $OUT/seg1.mov 3                     # segment 1
xcrun simctl ui $UDID appearance dark   # "paused": change happens while not recording
sleep 2
rec $OUT/seg2.mov 3                     # segment 2
xcrun simctl ui $UDID appearance light
for f in $OUT/seg*.mov; do echo "file '$f'" >> $OUT/list.txt; done
ffmpeg -v error -y -f concat -safe 0 -i $OUT/list.txt -c:v h264_videotoolbox -profile:v high -b:v 6M \
  -pix_fmt yuv420p -r 30 -movflags +faststart -an $OUT/joined.mp4
for f in $OUT/seg1.mov $OUT/seg2.mov $OUT/joined.mp4; do
  ffprobe -v error -show_entries stream=codec_name,profile,width,height:format=duration -of compact $f | tr '\n' ' '; echo " <- ${f:t}"; done
