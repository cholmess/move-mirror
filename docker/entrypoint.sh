#!/bin/sh
set -e
# Seed shared read-only data into the volume without overwriting anything already there.
for dir in /app/data-seed/*; do
  name=$(basename "$dir")
  if [ ! -e "/app/data/$name" ]; then cp -R "$dir" "/app/data/$name"; fi
done
exec "$@"
