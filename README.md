# EvoTranslator

Aplikasi terjemahan (PWA) dari Evolution Digital Studio. Tanpa login, tema sama dengan EvoLyric, EvoChord dan EvoBeat.

## Fitur
- Terjemahkan **kata maupun kalimat panjang** (sampai 3000 karakter, paragraf tetap terjaga).
- 20 bahasa: Indonesia, Inggris, Jawa, Sunda, Mandarin, Jepang, Korea, Arab, Spanyol, Prancis, Jerman, Portugis, Rusia, Italia, Belanda, Turki, Hindi, Thailand, Vietnam, Melayu. Bahasa asal bisa dideteksi otomatis.
- Untuk kata atau frasa pendek (maks. 3 kata): beberapa arti, jenis kata, **bentuk kata** (misalnya verb: dasar, lampau, participle, -ing; bahasa Indonesia: me-, di-, ber-, ter-, -kan, -i), 3 **contoh pemakaian** dengan terjemahannya, dan kata terkait.
- **Speech to text** (tombol mikrofon) dan **text to speech** (tombol speaker di input, hasil, bentuk kata, dan contoh).
- Riwayat 40 terakhir, salin hasil, tukar bahasa, bisa dipasang ke Home Screen dan jalan offline untuk tampilan (terjemahan tetap butuh internet).

## Arsitektur
- `www/` aplikasi statis (HTML, CSS, JS biasa tanpa build).
- `worker.js` Cloudflare Worker: `POST /api/translate` dan `POST /api/define`.
  - Kalimat: model `@cf/meta/m2m100-1.2b` (cadangan: Llama).
  - Kata: Llama 3.3 70B lewat Workers AI, hasil JSON dirapikan di worker.
  - Semua lewat binding `AI` di `wrangler.jsonc`, jadi tidak ada API key.
  - Hasil di-cache 30 hari di domain kustom, panjang input dibatasi, dan permintaan lintas origin ditolak.
- Speech memakai Web Speech API bawaan browser (suara dan pengenalan bergantung perangkat).

## Menjalankan
```
npm install
npx wrangler dev      # butuh login wrangler, Workers AI memakai akun Cloudflare
npx wrangler deploy
```
