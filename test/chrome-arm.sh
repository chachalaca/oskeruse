#!/bin/sh
# Chrome nativně i pod Intel verzí Node na Apple Silicon (jinak běží v emulaci a testy trvají několikrát déle)
exec arch -arm64 "$CHROME_BIN" "$@"
