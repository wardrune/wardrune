#!/bin/sh
# Render AppIcon.svg to the 1024px PNG the asset catalog needs. ponytail: JPEG hop strips alpha (App Store rejects it); flat colours so no visible loss.
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
sips -s format png AppIcon.svg --out "$tmp/icon.png" >/dev/null
sips -s format jpeg -s formatOptions 100 "$tmp/icon.png" --out "$tmp/icon.jpg" >/dev/null
sips -s format png "$tmp/icon.jpg" --out Assets.xcassets/AppIcon.appiconset/AppIcon.png >/dev/null
rm -rf "$tmp"
