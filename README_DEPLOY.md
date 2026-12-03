# Panduan Pelancaran (Deploy) — `MANHAJIAH AL-TARBIAH_PWA`

Aplikasi Web-PWA ***Manhajiyyah al-Tarbiyyah al-Da‘wiyyah*** sedia dilancarkan terus ke awan (Cloudflare Pages / Netlify / GitHub Pages) tanpa sebarang langkah *build* tambahan (100% statik, ringan, dan menyokong mod luar talian penuh).

## Pilihan 1: Cloudflare Pages / Workers (Disyorkan — sejajar `tanzir_pwa`)
1. Pastikan Wrangler CLI dipasang (`npm i -g wrangler` atau `npx wrangler`).
2. Jalankan perintah dari dalam folder `MANHAJIAH AL-TARBIAH_PWA`:
   ```powershell
   npx wrangler deploy
   ```
   *(atau muat naik folder `MANHAJIAH AL-TARBIAH_PWA` / fail `MANHAJIAH_AL_TARBIAH_PWA_DEPLOY.zip` terus melalui papan pemuka **Cloudflare Pages → Direct Upload**)*.

## Pilihan 2: Netlify Drop (Paling Pantas — 10 Saat)
1. Buka [https://app.netlify.com/drop](https://app.netlify.com/drop).
2. Seret dan lepas (*drag & drop*) folder `MANHAJIAH AL-TARBIAH_PWA` atau fail `MANHAJIAH_AL_TARBIAH_PWA_DEPLOY.zip`.
3. Pautan HTTPS rasmi akan tersedia serta-merta dan sedia dipasang ke telefon bimbit (Add to Home Screen)!

## Pilihan 3: Ujian Tempatan (Localhost)
- Klik dua kali pada `START_LOCALHOST.bat`, atau jalankan:
  ```powershell
  python -m http.server 8087
  ```
  kemudian buka `http://localhost:8087`.
