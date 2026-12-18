/* EvoTranslator front end. No login, no build step. Talks to /api/translate and /api/define (see worker.js). */
(function () {
  'use strict';
  var LANGS = [
    ['id', 'Indonesia', 'id-ID'], ['en', 'Inggris', 'en-US'], ['jv', 'Jawa', 'jv-ID'], ['su', 'Sunda', 'su-ID'],
    ['zh', 'Mandarin', 'zh-CN'], ['ja', 'Jepang', 'ja-JP'], ['ko', 'Korea', 'ko-KR'], ['ar', 'Arab', 'ar-SA'],
    ['es', 'Spanyol', 'es-ES'], ['fr', 'Prancis', 'fr-FR'], ['de', 'Jerman', 'de-DE'], ['pt', 'Portugis', 'pt-BR'],
    ['ru', 'Rusia', 'ru-RU'], ['it', 'Italia', 'it-IT'], ['nl', 'Belanda', 'nl-NL'], ['tr', 'Turki', 'tr-TR'],
    ['hi', 'Hindi', 'hi-IN'], ['th', 'Thailand', 'th-TH'], ['vi', 'Vietnam', 'vi-VN'], ['ms', 'Melayu', 'ms-MY']
  ];
  var BY = {}; LANGS.forEach(function (l) { BY[l[0]] = l; });
  var $ = function (id) { return document.getElementById(id); };
  var el = { from: $('from'), to: $('to'), src: $('src'), go: $('go'), mic: $('mic'), spkSrc: $('spkSrc'), clr: $('clr'), cnt: $('cnt'),
    hint: $('hint'), out: $('out'), outLbl: $('outLbl'), outTxt: $('outTxt'), spkOut: $('spkOut'), copy: $('copy'), dict: $('dict'),
    busy: $('busy'), hist: $('hist'), hList: $('hList'), toast: $('toast') };

  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage can be blocked */ } }
  var prefs = load('evotr.prefs', { from: 'id', to: 'en' });
  var hist = load('evotr.hist', []);
  var detected = null, lastOut = '', lastTo = 'en', token = 0, toastT;

  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function name(c) { return BY[c] ? BY[c][1] : c; }
  function toast(msg, err) { el.toast.textContent = msg; el.toast.className = 'toast on' + (err ? ' err' : ''); clearTimeout(toastT); toastT = setTimeout(function () { el.toast.className = 'toast'; }, 2400); }

  /* ---------- language pickers ---------- */
  function fillSelects() {
    el.from.innerHTML = ''; el.to.innerHTML = '';
    var a = h('option', null, detected && prefs.from === 'auto' ? 'Auto: ' + name(detected) : 'Deteksi otomatis'); a.value = 'auto'; el.from.appendChild(a);
    LANGS.forEach(function (l) {
      var o = h('option', null, l[1]); o.value = l[0]; el.from.appendChild(o);
      var p = h('option', null, l[1]); p.value = l[0]; el.to.appendChild(p);
    });
    el.from.value = prefs.from; el.to.value = prefs.to;
  }
  el.from.onchange = function () { prefs.from = el.from.value; detected = null; save('evotr.prefs', prefs); fillSelects(); if (el.src.value.trim()) run(); };
  el.to.onchange = function () { prefs.to = el.to.value; save('evotr.prefs', prefs); if (el.src.value.trim()) run(); };
  $('swap').onclick = function () {
    var f = prefs.from === 'auto' ? detected : prefs.from;
    if (!f) { toast('Pilih bahasa asal dulu'); return; }
    var t = prefs.to, had = lastOut;
    prefs.from = t; prefs.to = f; detected = null; save('evotr.prefs', prefs); fillSelects();
    if (had) el.src.value = had;        // the translation becomes the new input
    sync(); if (el.src.value.trim()) run(); else reset();
  };

  /* ---------- input ---------- */
  function words(t) { return t.trim().split(/\s+/).filter(Boolean); }
  function isWord(t) {
    t = t.trim();
    if (!t || t.length > 60 || /\n/.test(t)) return false;
    if (/^[\u3040-\u30ff\u4e00-\u9fff]{1,6}$/.test(t)) return true;
    return words(t).length <= 3 && !/[.!?,;:。！？]/.test(t.replace(/[.!?]$/, ''));
  }
  function grow() { el.src.style.height = 'auto'; el.src.style.height = Math.min(el.src.scrollHeight, window.innerHeight * 0.46) + 'px'; }
  function sync() {
    var n = el.src.value.length;
    el.clr.hidden = !n; el.cnt.textContent = n > 500 ? n + '/3000' : '';
    grow();
  }
  el.src.addEventListener('input', sync);
  el.src.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || isWord(el.src.value)) { e.preventDefault(); run(); }
  });
  el.clr.onclick = function () { el.src.value = ''; reset(); sync(); el.src.focus(); };
  el.go.onclick = function () { run(); };
  function reset() { token++; el.out.hidden = true; el.dict.hidden = true; el.hint.hidden = true; el.busy.hidden = true; lastOut = ''; }

  /* ---------- api ---------- */
  function post(path, body) {
    return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || 'http'); e.code = j.error; e.max = j.max; throw e; }
        return j;
      });
    });
  }
  function errMsg(e) {
    if (e.code === 'too_long') return 'Teks terlalu panjang (maksimal ' + (e.max || 3000) + ' karakter).';
    if (e.code === 'not_configured') return 'Layanan terjemahan belum aktif di server (binding AI Cloudflare).';
    if (e.code === 'upstream') return 'Server terjemahan sedang sibuk, coba lagi sebentar.';
    if (!navigator.onLine) return 'Kamu sedang offline.';
    return 'Gagal menerjemahkan, coba lagi.';
  }

  function run() {
    var text = el.src.value.trim();
    if (!text) { reset(); el.src.focus(); return; }
    var my = ++token;
    el.busy.hidden = false; el.go.disabled = true; el.hint.hidden = true;
    var word = isWord(text);
    var pr = word ? post('/api/define', { word: text, from: prefs.from, to: prefs.to }).catch(function (e) {
      if (e.code === 'too_long' || e.code === 'empty') throw e;
      return translateText(text).then(function (r) { r.fallbackText = true; return r; });
    }) : translateText(text);
    pr.then(function (r) {
      if (my !== token) return;
      el.busy.hidden = true; el.go.disabled = false;
      render(text, r, word && !r.fallbackText);
    }).catch(function (e) {
      if (my !== token) return;
      el.busy.hidden = true; el.go.disabled = false;
      toast(errMsg(e), true);
    });
  }
  function translateText(text) {
    return post('/api/translate', { text: text, from: prefs.from, to: prefs.to }).then(function (r) {
      if (r.same && prefs.from === 'auto') {              // typed in the target language: flip to the other of id/en
        var alt = r.from === 'id' ? 'en' : 'id';
        return post('/api/translate', { text: text, from: r.from, to: alt }).then(function (r2) { r2.retargeted = true; return r2; });
      }
      return r;
    });
  }

  /* ---------- render ---------- */
  function render(text, r, isDict) {
    var from = r.from || (prefs.from === 'auto' ? detected : prefs.from), to = r.to || prefs.to;
    if (prefs.from === 'auto' && from && from !== detected) { detected = from; var cur = el.from.value; fillSelects(); el.from.value = cur; }
    lastTo = to;
    el.out.hidden = false;
    el.dict.hidden = true; el.dict.innerHTML = '';
    el.hint.hidden = true;
    if (r.same) { el.hint.hidden = false; el.hint.textContent = 'Bahasa asal dan tujuan sama, tidak ada yang diterjemahkan.'; }
    if (r.retargeted) { el.hint.hidden = false; el.hint.textContent = 'Teks sudah berbahasa ' + name(prefs.to) + ', jadi diterjemahkan ke ' + name(to) + '.'; }

    var main = isDict ? r.translations[0] : r.text;
    lastOut = main;
    el.outLbl.textContent = name(to);
    el.outTxt.textContent = main;
    el.outTxt.lang = to;
    el.outTxt.className = 'otxt' + (main.length > 90 ? ' long' : '');
    el.out.dataset.lang = to; el.out.dataset.srclang = from || '';
    pushHist(text, main, from, to);
    if (isDict) renderDict(r, from, to);
    if (window.innerWidth < 720) el.out.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function speakBtn(txt, lang) {
    var b = h('button', 'ic'); b.type = 'button'; b.setAttribute('aria-label', 'Dengarkan');
    b.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8v4h3l4 3.5v-11L6 8zM13.5 7a4 4 0 0 1 0 6M15.5 4.8a7 7 0 0 1 0 10.4"/></svg>';
    b.onclick = function () { speak(txt, lang); };
    return b;
  }
  function sec(title) { var s = h('div', 'sec'); s.appendChild(h('h2', null, title)); return s; }
  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function again(t) { el.src.value = t; sync(); run(); window.scrollTo({ top: 0, behavior: 'smooth' }); }

  function renderDict(r, from, to) {
    var box = el.dict; box.hidden = false; box.innerHTML = '';
    var s1 = h('div', 'sec'), hd = h('div', 'head');
    hd.appendChild(h('span', 'w', r.word));
    if (r.pos) hd.appendChild(h('span', 'tag', r.pos));
    hd.appendChild(speakBtn(r.word, from));
    s1.appendChild(hd);
    if (r.translations.length > 1) {
      var ch = h('div', 'chips'); ch.style.marginTop = '12px';
      r.translations.forEach(function (t, i) {
        var c = h('button', 'chip' + (i ? '' : ' main'), t); c.type = 'button';
        c.onclick = function () { speak(t, to); };
        ch.appendChild(c);
      });
      s1.appendChild(ch);
    }
    box.appendChild(s1);

    if (r.forms.length) {
      var s2 = sec('Bentuk kata'), g = h('div', 'forms');
      r.forms.forEach(function (f) {
        var d = h('div', 'form'); d.appendChild(h('small', null, f.label)); d.appendChild(h('b', null, f.value));
        d.onclick = function () { speak(f.value, from); };
        g.appendChild(d);
      });
      s2.appendChild(g); box.appendChild(s2);
    }
    if (r.examples.length) {
      var s3 = sec('Contoh pemakaian'), re = new RegExp('(' + r.word.split(/\s+/).map(esc).join('|') + ')', 'ig');
      r.examples.forEach(function (e) {
        var row = h('div', 'ex'), t = h('div', 't'), s = h('div', 's');
        e.src.split(re).forEach(function (p, i) { s.appendChild(i % 2 ? h('mark', null, p) : document.createTextNode(p)); });
        t.appendChild(s); t.appendChild(h('div', 'g', e.tgt));
        row.appendChild(t); row.appendChild(speakBtn(e.src, from));
        s3.appendChild(row);
      });
      box.appendChild(s3);
    }
    if (r.related.length) {
      var s4 = sec('Kata terkait'), c2 = h('div', 'chips');
      r.related.forEach(function (t) { var c = h('button', 'chip', t); c.type = 'button'; c.onclick = function () { again(t); }; c2.appendChild(c); });
      s4.appendChild(c2); box.appendChild(s4);
    }
  }

  /* ---------- text to speech ---------- */
  var voices = [];
  function loadVoices() { try { voices = speechSynthesis.getVoices() || []; } catch (e) { voices = []; } }
  if ('speechSynthesis' in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
  function bcp(c) { return BY[c] ? BY[c][2] : (c || 'en-US'); }
  function speak(text, lang) {
    if (!text) return;
    if (!('speechSynthesis' in window)) { toast('Browser ini belum mendukung text to speech', true); return; }
    try {
      speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text), tag = bcp(lang);
      u.lang = tag; u.rate = 0.95;
      var v = voices.filter(function (x) { return x.lang && x.lang.replace('_', '-').toLowerCase() === tag.toLowerCase(); })[0] ||
              voices.filter(function (x) { return x.lang && x.lang.toLowerCase().indexOf(tag.slice(0, 2).toLowerCase()) === 0; })[0];
      if (v) u.voice = v; else if (voices.length && lang !== 'en') toast('Suara ' + name(lang) + ' belum terpasang di perangkat ini');
      speechSynthesis.speak(u);
    } catch (e) { toast('Gagal memutar suara', true); }
  }
  el.spkSrc.onclick = function () { var t = el.src.value.trim(); if (t) speak(t, prefs.from === 'auto' ? detected : prefs.from); };
  el.spkOut.onclick = function () { speak(lastOut ? el.outTxt.textContent : '', lastTo); };
  el.copy.onclick = function () {
    var t = el.outTxt.textContent;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Tersalin'); }, function () {
      var r = document.createRange(); r.selectNodeContents(el.outTxt); var s = getSelection(); s.removeAllRanges(); s.addRange(r);
      try { document.execCommand('copy'); toast('Tersalin'); } catch (e) { toast('Tekan lama untuk menyalin'); }
    });
  };

  /* ---------- speech to text ---------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, rec = null;
  function stopRec() { if (rec) { try { rec.stop(); } catch (e) { /* already stopped */ } } }
  el.mic.onclick = function () {
    if (!SR) { toast('Browser ini belum mendukung speech to text. Pakai tombol mikrofon di keyboard.', true); return; }
    if (rec) { stopRec(); return; }
    var got = '';
    rec = new SR();
    rec.lang = bcp(prefs.from === 'auto' ? (detected || 'id') : prefs.from);
    rec.interimResults = true; rec.continuous = false;
    rec.onresult = function (e) {
      var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript;
      got = t.trim(); el.src.value = got; sync();
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Izin mikrofon ditolak', true);
      else if (e.error === 'no-speech') toast('Suara tidak terdengar');
      else if (e.error !== 'aborted') toast('Mikrofon bermasalah (' + e.error + ')', true);
    };
    rec.onend = function () { rec = null; el.mic.classList.remove('rec'); if (got) run(); };
    try { rec.start(); el.mic.classList.add('rec'); toast('Silakan bicara dalam bahasa ' + name(prefs.from === 'auto' ? (detected || 'id') : prefs.from)); }
    catch (e) { rec = null; toast('Mikrofon tidak bisa dibuka', true); }
  };

  /* ---------- history ---------- */
  function pushHist(a, b, f, t) {
    hist = hist.filter(function (x) { return !(x.a === a && x.t === t); });
    hist.unshift({ a: a.slice(0, 300), b: String(b).slice(0, 300), f: f, t: t });
    hist = hist.slice(0, 40); save('evotr.hist', hist);
  }
  function drawHist() {
    el.hList.innerHTML = '';
    if (!hist.length) { el.hList.appendChild(h('div', 'empty', 'Belum ada riwayat.')); return; }
    hist.forEach(function (x) {
      var d = h('div', 'hi'); d.appendChild(h('small', null, name(x.f) + ' → ' + name(x.t)));
      d.appendChild(h('div', 'a', x.a)); d.appendChild(h('div', 'b', x.b));
      d.onclick = function () {
        prefs.from = x.f && BY[x.f] ? x.f : 'auto'; prefs.to = x.t; save('evotr.prefs', prefs); detected = null; fillSelects();
        el.hist.hidden = true; again(x.a);
      };
      el.hList.appendChild(d);
    });
  }
  $('bHist').onclick = function () { drawHist(); el.hist.hidden = false; };
  $('hClose').onclick = function () { el.hist.hidden = true; };
  $('hClear').onclick = function () { hist = []; save('evotr.hist', hist); drawHist(); };

  /* ---------- start ---------- */
  if (!BY[prefs.to]) prefs.to = 'en';
  if (prefs.from !== 'auto' && !BY[prefs.from]) prefs.from = 'id';
  fillSelects(); sync();
  if (!SR) el.mic.style.opacity = '.55';
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(function () { /* offline shell is optional */ });
  var q = new URLSearchParams(location.search).get('q') || new URLSearchParams(location.search).get('text');
  if (q) { el.src.value = q; sync(); run(); }
})();
