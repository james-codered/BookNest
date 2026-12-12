#!/data/data/com.termux/files/usr/bin/sh
# Starts BookNest on http://localhost:8080 (always use this exact address: your library is stored per address).
cd "$(dirname "$0")" || exit 1
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
echo "BookNest is running. Open Chrome and go to:  http://localhost:8080"
echo "Press Ctrl+C to stop."
exec python serve.py 8080
