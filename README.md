# EvoTranslator

Aplikasi terjemahan (PWA) pribadi dari Evolution Digital Studio, tema sama dengan EvoLyric, EvoChord dan EvoBeat.

## Akses pribadi
Kunci akses bersifat opsional. Selama secret `ACCESS_KEY` belum dipasang, API **terbuka** (enak untuk testing, tapi siapa pun yang tahu link-nya bisa memakai kuota Workers AI). Begitu secret dipasang, semua `/api/*` butuh kunci itu. Pasang **secret** `ACCESS_KEY` di Cloudflare (Workers & Pages > evotranslator > Settings > Variables and Secrets > Add > tipe Secret). Pertama kali buka app, masukkan kunci itu; tersimpan di perangkat. Kunci tidak dicek di sisi app, jadi tanpa secret tidak ada layar kunci. Jangan taruh kunci di repo (repo ini publik).

## Fitur
- **Dua kotak, terjemahan live**: hasil muncul di bawah saat mengetik atau bicara, tanpa tombol. Untuk kata, terjemahan cepat tampil dulu, kamus menyusul.
- **Mode percakapan**: tab Percakapan punya dua mikrofon (satu per bahasa). Tekan mikrofon bahasamu, bicara, terjemahan muncul sebagai gelembung chat dan otomatis dibacakan.
- Terjemahkan **kata maupun kalimat panjang** (sampai 3000 karakter, paragraf tetap terjaga).
- 20 bahasa: Indonesia, Inggris, Jawa, Sunda, Mandarin, Jepang, Korea, Arab, Spanyol, Prancis, Jerman, Portugis, Rusia, Italia, Belanda, Turki, Hindi, Thailand, Vietnam, Melayu. Bahasa asal bisa dideteksi otomatis.
- Untuk kata atau frasa pendek (maks. 3 kata): beberapa arti, jenis kata, **bentuk kata** (misalnya verb: dasar, lampau, participle, -ing; bahasa Indonesia: me-, di-, ber-, ter-, -kan, -i), 3 **contoh pemakaian** dengan terjemahannya, dan kata terkait.
- **Speech to text** (tombol mikrofon) dan **text to speech** (tombol speaker di input, hasil, bentuk kata, dan contoh).
- Riwayat 40 terakhir, salin hasil, tukar bahasa, bisa dipasang ke Home Screen dan jalan offline untuk tampilan (terjemahan tetap butuh internet).

## Arsitektur
- `www/` aplikasi statis (HTML, CSS, JS biasa tanpa build).
- `worker.js` Cloudflare Worker: `POST /api/translate` dan `POST /api/define`.
  - Kalimat: model `@cf/meta/m2m100-1.2b` (cadangan: Llama).
  - Kata: Llama 3.1 8B fast lewat Workers AI (cadangan: Llama 3.3 70B), hasil JSON dirapikan di worker.
  - Semua lewat binding `AI` di `wrangler.jsonc`, jadi tidak ada API key.
  - Hasil di-cache 30 hari di domain kustom, panjang input dibatasi, dan permintaan lintas origin ditolak. Kunci dicek di worker dengan perbandingan waktu-konstan.
- Speech memakai Web Speech API bawaan browser (suara dan pengenalan bergantung perangkat).

## Menjalankan
```
npm install
npx wrangler dev      # butuh login wrangler, Workers AI memakai akun Cloudflare
npx wrangler deploy
```
