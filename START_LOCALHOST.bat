@echo off
title Manhajiyyah al-Tarbiyyah al-Da'wiyyah — Pelayan PWA Tempatan
echo ================================================================
echo  Memulakan Aplikasi Web-PWA: Manhajiyyah al-Tarbiyyah al-Da'wiyyah
echo  Buka pelayar anda di: http://localhost:8087
echo  Tekan CTRL+C untuk berhenti.
echo ================================================================
start "" http://localhost:8087
python -m http.server 8087
pause
