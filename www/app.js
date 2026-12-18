/* EvoTranslator front end (private). No build step. Talks to /api/* (see worker.js) with the access key in x-evo-key. */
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
  var el = { from: $('from'), to: $('to'), src: $('src'), mic: $('mic'), spkSrc: $('spkSrc'), clr: $('clr'), cnt: $('cnt'),
    hint: $('hint'), outLbl: $('outLbl'), outMs: $('outMs'), outTxt: $('outTxt'), spkOut: $('spkOut'), copy: $('copy'), dict: $('dict'), busy: $('busy'),
    hist: $('hist'), hList: $('hList'), toast: $('toast'), lock: $('lock'), lockK: $('lockK'), lockM: $('lockM'),
    chat: $('chat'), cA: $('cA'), cB: $('cB'), micA: $('micA'), micB: $('micB'), cSpeak: $('cSpeak') };

  function load(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage can be blocked */ } }
  var prefs = load('evotr.prefs', { from: 'id', to: 'en' });
  var conv = load('evotr.conv', { a: 'id', b: 'en', speak: true });
  var hist = load('evotr.hist', []);
  var key = load('evotr.key', '');
  var dstate = { word: '', main: null, ex: null, from: null, to: null };
  var detected = null, lastOut = '', lastTo = 'en', token = 0, toastT, timer, ctrl, histT;

  function h(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function name(c) { return BY[c] ? BY[c][1] : c; }
  function toast(msg, err) { el.toast.textContent = msg; el.toast.className = 'toast on' + (err ? ' err' : ''); clearTimeout(toastT); toastT = setTimeout(function () { el.toast.className = 'toast'; }, 2600); }
  var ICON_SPK = '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8v4h3l4 3.5v-11L6 8zM13.5 7a4 4 0 0 1 0 6M15.5 4.8a7 7 0 0 1 0 10.4"/></svg>';

  /* ---------- access key (private app) ---------- */
  function api(path, body, signal, k) {
    return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-evo-key': k == null ? key : k }, body: JSON.stringify(body || {}), signal: signal }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || 'http'); e.code = j.error; e.max = j.max; e.status = r.status; throw e; }
        var ms = r.headers.get('x-ms'); j._ms = ms == null ? null : +ms; j._cache = r.headers.get('x-cache');
        return j;
      });
    });
  }
  function post(path, body, signal) {
    return api(path, body, signal).catch(function (e) { if (e.status === 401) showLock('Kunci tidak cocok atau sudah diganti.'); throw e; });
  }
  function showLock(msg) { key = ''; save('evotr.key', ''); el.lock.hidden = false; el.lockM.textContent = msg || ''; el.lockK.value = ''; setTimeout(function () { el.lockK.focus(); }, 50); }
  $('lockF').onsubmit = function (ev) {
    ev.preventDefault();
    var k = el.lockK.value.trim(); if (!k) return;
    el.lockM.textContent = 'Memeriksa…';
    api('/api/ping', {}, null, k).then(function () {
      key = k; save('evotr.key', k); el.lock.hidden = true; el.lockM.textContent = ''; boot();
    }).catch(function (e) {
      el.lockM.textContent = e.code === 'no_key' ? 'Kunci akses belum dipasang di Cloudflare (secret ACCESS_KEY).' : e.status === 401 ? 'Kunci salah.' : 'Tidak bisa terhubung ke server.';
    });
  };

  /* ---------- tabs ---------- */
  function tab(n) {
    var c = n === 'conv';
    $('pageText').hidden = c; $('pageConv').hidden = !c;
    document.body.classList.toggle('conv', c);
    $('tText').classList.toggle('on', !c); $('tConv').classList.toggle('on', c);
    $('tText').setAttribute('aria-selected', String(!c)); $('tConv').setAttribute('aria-selected', String(c));
    stopRec(true); try { speechSynthesis.cancel(); } catch (e) { /* no tts */ }
    save('evotr.tab', n);
  }
  $('tText').onclick = function () { tab('text'); };
  $('tConv').onclick = function () { tab('conv'); };

  /* ---------- language pickers (text tab) ---------- */
  function fillSelects() {
    el.from.innerHTML = ''; el.to.innerHTML = '';
    var a = h('option', null, detected && prefs.from === 'auto' ? 'Auto: ' + name(detected) : 'Deteksi otomatis'); a.value = 'auto'; el.from.appendChild(a);
    LANGS.forEach(function (l) {
      var o = h('option', null, l[1]); o.value = l[0]; el.from.appendChild(o);
      var p = h('option', null, l[1]); p.value = l[0]; el.to.appendChild(p);
    });
    el.from.value = prefs.from; el.to.value = prefs.to;
  }
  el.from.onchange = function () { prefs.from = el.from.value; detected = null; save('evotr.prefs', prefs); fillSelects(); schedule(true); };
  el.to.onchange = function () { prefs.to = el.to.value; save('evotr.prefs', prefs); schedule(true); };
  $('swap').onclick = function () {
    var f = prefs.from === 'auto' ? detected : prefs.from;
    if (!f) { toast('Pilih bahasa asal dulu'); return; }
    var t = prefs.to, had = lastOut;
    prefs.from = t; prefs.to = f; detected = null; save('evotr.prefs', prefs); fillSelects();
    if (had) el.src.value = had;        // the translation becomes the new input
    sync(); schedule(true);
  };

  /* ---------- input: translate live while typing or speaking ---------- */
  function words(t) { return t.trim().split(/\s+/).filter(Boolean); }
  function isWord(t) {
    t = t.trim();
    if (!t || t.length > 60 || /\n/.test(t)) return false;
    if (/^[\u3040-\u30ff\u4e00-\u9fff]{1,6}$/.test(t)) return true;
    return words(t).length <= 3 && !/[.!?,;:。！？]/.test(t.replace(/[.!?]$/, ''));
  }
  function grow() { el.src.style.height = 'auto'; el.src.style.height = Math.min(el.src.scrollHeight, window.innerHeight * 0.46) + 'px'; }
  function sync() { var n = el.src.value.length; el.clr.hidden = !n; el.cnt.textContent = n > 500 ? n + '/3000' : ''; grow(); }
  function schedule(now) {
    clearTimeout(timer);
    if (!el.src.value.trim()) { reset(); return; }
    timer = setTimeout(run, now ? 0 : (isWord(el.src.value) ? 250 : 450));
  }
  el.src.addEventListener('input', function () { sync(); schedule(false); });
  el.src.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && isWord(el.src.value)) { e.preventDefault(); schedule(true); } });
  el.clr.onclick = function () { el.src.value = ''; reset(); sync(); el.src.focus(); };
  function setBusy(b) { el.busy.hidden = !b; }
  function reset() {
    token++; clearTimeout(timer); if (ctrl) ctrl.abort();
    setBusy(false); lastOut = ''; el.outTxt.textContent = ''; el.outMs.textContent = ''; el.outLbl.textContent = name(prefs.to);
    el.dict.hidden = true; el.dict.innerHTML = ''; el.hint.hidden = true;
  }

  function errMsg(e) {
    if (e.code === 'too_long') return 'Teks terlalu panjang (maksimal ' + (e.max || 3000) + ' karakter).';
    if (e.code === 'not_configured') return 'Binding AI Cloudflare belum aktif di server.';
    if (e.code === 'no_key') return 'Kunci akses belum dipasang di Cloudflare (secret ACCESS_KEY).';
    if (e.code === 'upstream') return 'Server terjemahan sedang sibuk, coba lagi sebentar.';
    if (!navigator.onLine) return 'Kamu sedang offline.';
    return 'Gagal menerjemahkan, coba lagi.';
  }
  function translateText(text, signal) {
    return post('/api/translate', { text: text, from: prefs.from, to: prefs.to }, signal).then(function (r) {
      if (r.same && prefs.from === 'auto') {              // typed in the target language: flip to the other of id/en
        var alt = r.from === 'id' ? 'en' : 'id';
        return post('/api/translate', { text: text, from: r.from, to: alt }, signal).then(function (r2) { r2.retargeted = true; return r2; });
      }
      return r;
    });
  }

  function fmtMs(total, srv, cache) {
    return '· ' + (total / 1000).toFixed(1) + ' dtk' + (cache === 'hit' ? ' (cache)' : srv != null ? ' (server ' + (srv / 1000).toFixed(1) + ')' : '');
  }
  function run() {
    var text = el.src.value.trim();
    if (!text) { reset(); return; }
    if (ctrl) ctrl.abort();
    ctrl = new AbortController();
    var my = ++token, sig = ctrl.signal, word = isWord(text), t0 = performance.now();
    setBusy(true); el.hint.hidden = true; el.outMs.textContent = '';
    dstate = { word: text, main: null, ex: null, from: null, to: null };
    if (word) { el.dict.hidden = false; drawDict(); } else { el.dict.hidden = true; el.dict.innerHTML = ''; }

    /* the machine translation and the two dictionary calls all start at once and each shows up as soon as it is ready */
    translateText(text, sig).then(function (r) {
      if (my !== token) return;
      setBusy(false); renderMain(text, r);
      el.outMs.textContent = fmtMs(performance.now() - t0, r._ms, r._cache);
      dstate.from = dstate.from || r.from; dstate.to = r.to; if (word) drawDict();
    }).catch(function (e) {
      if (my !== token || e.name === 'AbortError') return;
      setBusy(false); toast(errMsg(e), true);
    });
    if (word) {
      var base = { word: text, from: prefs.from, to: prefs.to };
      var dfail = function (which) { return function (e) { if (my !== token || e.name === 'AbortError') return; dstate[which] = false; drawDict(); }; };
      post('/api/define', { word: base.word, from: base.from, to: base.to, part: 'main' }, sig).then(function (d) {
        if (my !== token) return;
        dstate.main = d; dstate.from = d.from; dstate.to = d.to;
        if (!lastOut && d.translations && d.translations[0] && !d.same) { setBusy(false); renderMain(text, { text: d.translations[0], from: d.from, to: d.to }); }
        drawDict();
      }, dfail('main'));
      post('/api/define', { word: base.word, from: base.from, to: base.to, part: 'examples' }, sig).then(function (d) {
        if (my !== token) return;
        dstate.ex = d.examples || []; drawDict();
      }, dfail('ex'));
    }
  }

  /* ---------- render ---------- */
  function renderMain(text, r) {
    var from = r.from || (prefs.from === 'auto' ? detected : prefs.from), to = r.to || prefs.to;
    if (prefs.from === 'auto' && from && from !== detected) { detected = from; fillSelects(); }
    lastTo = to; lastOut = r.text;
    el.outLbl.textContent = name(to);
    el.outTxt.textContent = r.text;
    el.outTxt.lang = to;
    el.outTxt.className = 'otxt' + (r.text.length > 90 ? ' long' : '');
    el.hint.hidden = true;
    if (r.same) { el.hint.hidden = false; el.hint.textContent = 'Bahasa asal dan tujuan sama, tidak ada yang diterjemahkan.'; }
    if (r.retargeted) { el.hint.hidden = false; el.hint.textContent = 'Teks sudah berbahasa ' + name(prefs.to) + ', jadi diterjemahkan ke ' + name(to) + '.'; }
    clearTimeout(histT); histT = setTimeout(function () { pushHist(text, r.text, from, to); }, 2500);   // only keep what stayed on screen
  }
  function speakBtn(txt, lang) {
    var b = h('button', 'ic'); b.type = 'button'; b.setAttribute('aria-label', 'Dengarkan'); b.innerHTML = ICON_SPK;
    b.onclick = function () { speak(txt, lang); };
    return b;
  }
  function sec(title) { var s = h('div', 'sec'); s.appendChild(h('h2', null, title)); return s; }
  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function again(t) { el.src.value = t; sync(); schedule(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }

  function waitSec(txt) { var w = h('div', 'sec wait'), b = h('div', 'busy'); b.appendChild(h('i')); b.appendChild(h('i')); b.appendChild(h('i')); w.appendChild(b); w.appendChild(h('span', null, txt)); return w; }
  function drawDict() {
    var d = dstate, box = el.dict; box.innerHTML = '';
    if ((d.main && d.main.same) || (d.main === false && d.ex === false)) { box.hidden = true; return; }
    box.hidden = false;
    var r = d.main, from = (r && r.from) || d.from || prefs.from, to = (r && r.to) || d.to || prefs.to;
    if (r === null) box.appendChild(waitSec('Memuat bentuk kata…'));
    if (r) {
      var s1 = h('div', 'sec'), hd = h('div', 'head');
      hd.appendChild(h('span', 'w', d.word));
      if (r.pos) hd.appendChild(h('span', 'tag', r.pos));
      hd.appendChild(speakBtn(d.word, from));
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
          var fd = h('div', 'form'); fd.appendChild(h('small', null, f.label)); fd.appendChild(h('b', null, f.value));
          fd.onclick = function () { speak(f.value, from); };
          g.appendChild(fd);
        });
        s2.appendChild(g); box.appendChild(s2);
      }
    }
    if (d.ex === null && d.main !== false) box.appendChild(waitSec('Memuat contoh pemakaian…'));
    if (d.ex && d.ex.length) {
      var s3 = sec('Contoh pemakaian'), re = new RegExp('(' + d.word.split(/\s+/).map(esc).join('|') + ')', 'ig');
      d.ex.forEach(function (e) {
        var row = h('div', 'ex'), t = h('div', 't'), s = h('div', 's');
        e.src.split(re).forEach(function (p, i) { s.appendChild(i % 2 ? h('mark', null, p) : document.createTextNode(p)); });
        t.appendChild(s); t.appendChild(h('div', 'g', e.tgt));
        row.appendChild(t); row.appendChild(speakBtn(e.src, from));
        s3.appendChild(row);
      });
      box.appendChild(s3);
    }
    if (r && r.related.length) {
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
  el.spkOut.onclick = function () { speak(lastOut, lastTo); };
  el.copy.onclick = function () {
    var t = el.outTxt.textContent; if (!t) return;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('Tersalin'); }, function () {
      var r = document.createRange(); r.selectNodeContents(el.outTxt); var s = getSelection(); s.removeAllRanges(); s.addRange(r);
      try { document.execCommand('copy'); toast('Tersalin'); } catch (e) { toast('Tekan lama untuk menyalin'); }
    });
  };

  /* ---------- speech to text (shared by the text tab and the conversation tab) ---------- */
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition, rec = null;
  function stopRec(silent) { if (rec) { rec._silent = !!silent; try { silent ? rec.abort() : rec.stop(); } catch (e) { /* already stopped */ } } }
  function listen(lang, btn, onText, onDone) {
    if (!SR) { toast('Browser ini belum mendukung speech to text. Pakai tombol mikrofon di keyboard.', true); return; }
    if (rec) { stopRec(); return; }
    try { speechSynthesis.cancel(); } catch (e) { /* no tts */ }
    var got = '', r = new SR();
    r.lang = bcp(lang); r.interimResults = true; r.continuous = false;
    r.onresult = function (e) { var t = ''; for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript; got = t.trim(); onText(got); };
    r.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('Izin mikrofon ditolak', true);
      else if (e.error === 'no-speech') toast('Suara tidak terdengar');
      else if (e.error !== 'aborted') toast('Mikrofon bermasalah (' + e.error + ')', true);
    };
    r.onend = function () { var silent = r._silent; rec = null; btn.classList.remove('rec'); onDone(silent ? '' : got); };
    rec = r;
    try { r.start(); btn.classList.add('rec'); }
    catch (e) { rec = null; toast('Mikrofon tidak bisa dibuka', true); }
  }
  el.mic.onclick = function () {
    var l = prefs.from === 'auto' ? (detected || 'id') : prefs.from;
    listen(l, el.mic, function (t) { el.src.value = t; sync(); schedule(false); }, function (t) { if (t) schedule(true); });
  };

  /* ---------- conversation ---------- */
  function fillConv() {
    [el.cA, el.cB].forEach(function (s) { s.innerHTML = ''; LANGS.forEach(function (l) { var o = h('option', null, l[1]); o.value = l[0]; s.appendChild(o); }); });
    el.cA.value = conv.a; el.cB.value = conv.b;
    $('micAL').textContent = name(conv.a); $('micBL').textContent = name(conv.b);
    el.cSpeak.classList.toggle('on', !!conv.speak); el.cSpeak.setAttribute('aria-pressed', String(!!conv.speak));
    if (!el.chat.children.length) emptyChat();
  }
  function emptyChat() { el.chat.innerHTML = ''; el.chat.appendChild(h('div', 'empty', 'Tekan mikrofon di bahasamu, lalu bicara. Terjemahannya muncul dan dibacakan untuk lawan bicara.')); }
  function convChanged(which) {
    if (conv.a === conv.b) { if (which === 'a') conv.b = conv.a === 'en' ? 'id' : 'en'; else conv.a = conv.b === 'en' ? 'id' : 'en'; }
    save('evotr.conv', conv); fillConv();
  }
  el.cA.onchange = function () { conv.a = el.cA.value; convChanged('a'); };
  el.cB.onchange = function () { conv.b = el.cB.value; convChanged('b'); };
  $('cSwap').onclick = function () { var t = conv.a; conv.a = conv.b; conv.b = t; save('evotr.conv', conv); fillConv(); };
  el.cSpeak.onclick = function () { conv.speak = !conv.speak; save('evotr.conv', conv); fillConv(); if (!conv.speak) try { speechSynthesis.cancel(); } catch (e) { /* none */ } };
  $('cClear').onclick = function () { stopRec(true); emptyChat(); };

  function bubble(side) {
    var m = h('div', 'msg ' + side), tx = h('div', 'tx');
    tx.appendChild(h('div', 'o')); tx.appendChild(h('div', 't'));
    m.appendChild(tx);
    var e = el.chat.querySelector('.empty'); if (e) e.remove();
    el.chat.appendChild(m); el.chat.scrollTop = el.chat.scrollHeight;
    return m;
  }
  function convMic(side) {
    var from = side === 'a' ? conv.a : conv.b, to = side === 'a' ? conv.b : conv.a, btn = side === 'a' ? el.micA : el.micB, live = null;
    listen(from, btn, function (t) {
      if (!live) { live = bubble(side); live.classList.add('live'); }
      live.querySelector('.o').textContent = t; el.chat.scrollTop = el.chat.scrollHeight;
    }, function (t) {
      if (!live) return;
      if (!t) { live.remove(); if (!el.chat.children.length) emptyChat(); return; }
      var m = live; m.classList.remove('live');
      m.querySelector('.o').textContent = t; m.querySelector('.t').textContent = '…';
      post('/api/translate', { text: t, from: from, to: to }).then(function (r) {
        m.querySelector('.t').textContent = r.text; m.querySelector('.t').lang = to;
        m.appendChild(speakBtn(r.text, to)); el.chat.scrollTop = el.chat.scrollHeight;
        if (conv.speak) speak(r.text, to);
      }).catch(function (e) { m.remove(); if (!el.chat.children.length) emptyChat(); toast(errMsg(e), true); });
    });
  }
  el.micA.onclick = function () { convMic('a'); };
  el.micB.onclick = function () { convMic('b'); };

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
        el.hist.hidden = true; tab('text'); again(x.a);
      };
      el.hList.appendChild(d);
    });
  }
  $('bHist').onclick = function () { drawHist(); el.hist.hidden = false; };
  $('hClose').onclick = function () { el.hist.hidden = true; };
  $('hClear').onclick = function () { hist = []; save('evotr.hist', hist); drawHist(); };

  /* ---------- start ---------- */
  var booted = false;
  function boot() {
    if (booted) return; booted = true;
    api('/api/translate', { text: 'hi', from: 'en', to: 'id' }).catch(function () { /* warm-up only */ });   // wakes the translation model before the first real request
    var q = new URLSearchParams(location.search), t = q.get('q') || q.get('text');
    if (t) { tab('text'); el.src.value = t; sync(); schedule(true); }
  }
  if (!BY[prefs.to]) prefs.to = 'en';
  if (prefs.from !== 'auto' && !BY[prefs.from]) prefs.from = 'id';
  if (!BY[conv.a]) conv.a = 'id'; if (!BY[conv.b] || conv.b === conv.a) conv.b = conv.a === 'en' ? 'id' : 'en';
  fillSelects(); fillConv(); sync(); reset();
  if (!SR) { el.mic.style.opacity = '.55'; el.micA.style.opacity = el.micB.style.opacity = '.6'; }
  if (load('evotr.tab', 'text') === 'conv') tab('conv');
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(function () { /* offline shell is optional */ });
  /* No ACCESS_KEY on the server -> open, no lock screen. With one set, a missing or wrong stored key shows the lock. */
  api('/api/ping', {}).then(boot, function (e) { if (e.status === 401) showLock(key ? 'Kunci tidak cocok atau sudah diganti.' : ''); else boot(); });
})();
