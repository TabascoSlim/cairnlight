#!/usr/bin/env bash
# Turns the recorded demo (docs/demo-raw/demo.webm) into files GitHub shows inline:
#   docs/demo.gif  for the README (a GIF in the repo plays inline; an .mp4 in the repo doesn't)
#   docs/demo.mp4  small and sharp; drag it into GitHub's README editor to get an inline player
# Needs ffmpeg. Uses gifski for a better-looking GIF when it's installed.
set -euo pipefail
cd "$(dirname "$0")/../.."

IN=docs/demo-raw/demo.webm
[ -f "$IN" ] || { echo "convert: $IN not found; run scripts/demo/record-demo.ts first" >&2; exit 1; }
WIDTH=${WIDTH:-960}
FPS=${FPS:-10}

ffmpeg -y -loglevel error -i "$IN" -vf "scale=$WIDTH:-2:flags=lanczos" \
  -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -movflags +faststart -an docs/demo.mp4

if command -v gifski >/dev/null; then
  ffmpeg -y -loglevel error -i "$IN" -vf "fps=$FPS,scale=$WIDTH:-2:flags=lanczos" -f yuv4mpegpipe - |
    gifski --fps "$FPS" --width "$WIDTH" --quality 80 -o docs/demo.gif -
else
  ffmpeg -y -loglevel error -i "$IN" -filter_complex \
    "fps=$FPS,scale=$WIDTH:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
    docs/demo.gif
fi

for f in docs/demo.mp4 docs/demo.gif; do
  printf '%s  %s\n' "$(du -h "$f" | cut -f1)" "$f"
done
echo "GitHub shows files under 10 MB inline; if the GIF is bigger, try FPS=8 or WIDTH=800."
