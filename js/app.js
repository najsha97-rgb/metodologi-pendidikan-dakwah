/* ==========================================================================
   Manhajiyyah al-Tarbiyyah al-Da'wiyyah — PWA Application Engine
   ========================================================================== */

(() => {
  'use strict';

  const ARABIC_DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
  const STORAGE_KEYS = {
    COLOR_SCHEME: 'color-scheme',
    LAST_READ: 'manhajiah_last_read',
    BOOKMARKS: 'manhajiah_bookmarks',
    FONT_SCALE: 'manhajiah_font_scale',
    READ_MODE: 'manhajiah_read_mode',
    TASYKIL: 'manhajiah_tasykil',
    FOCUS_MODE: 'manhajiah_focus_mode',
    AR_VOICE: 'manhajiah_ar_voice',
    TTS_RATE: 'manhajiah_tts_rate',
  };

  const state = {
    manifest: null,
    quotes: [],
    footnotes: [],
    infografikData: null,
    gagasanPbi: null,
    quizGroups: [],
    quizItems: [],
    searchIndex: null,
    chapterCache: new Map(),
    currentChapterId: 'ch00',
    currentSectionIdx: 0,
    focusMode: 'subtopic', // subtopic | all
    sidebarTab: 'subtopics', // subtopics | chapters
    currentView: 'beranda',
    readMode: 'melayu', // melayu | dwibahasa | arab
    showTasykil: true,
    fontScale: 1.0,
    bookmarks: [],
    activeQuoteTheme: 'Semua',
    activeInfoCat: 'all',
    activeInfoSubtab: 'modules',
    deferredInstallPrompt: null,
    arVoice: '',
    ttsRate: 0.95,
    ttsSessionId: 0,
    speakingScope: null, // { type: 'subtopic' | 'page' | 'quote', id }
  };

  // --- Safe Storage Helpers ---
  function readLS(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch {
      return fallback;
    }
  }

  function writeLS(key, val) {
    try {
      if (val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, val);
    } catch {}
  }

  function normalizeSearchText(text) {
    return String(text || '')
      .replace(ARABIC_DIACRITICS, '')
      .replace(/\u0640/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[āĀ]/g, 'a')
      .replace(/[īĪ]/g, 'i')
      .replace(/[ūŪ]/g, 'u')
      .replace(/[ṣṢ]/g, 's')
      .replace(/[ḍḌ]/g, 'd')
      .replace(/[ṭṬ]/g, 't')
      .replace(/[ẓẒ]/g, 'z')
      .replace(/[ḥḤ]/g, 'h')
      .replace(/[‘’'ʻ`]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getVoiceScore(v) {
    const name = (v.name || '').toLowerCase();
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    const isOnline = /online|natural/.test(name);
    if (/hamed/.test(name) && isOnline) return 1;
    if (/zariyah|salma|shakir|bassel|hamdan|omar|layla/.test(name) && isOnline) return 2;
    if (isOnline) return 3;
    if (/maged|tarik|laila/.test(name)) return 4;
    if (/google/.test(name)) return 5;
    if (/hamed/.test(name)) return 6;
    if (/naayf|zariyah|salma|shakir/.test(name)) return 7;
    if (lang === 'ar-sa') return 8;
    return 9;
  }

  function getArabicVoices() {
    if (!('speechSynthesis' in window)) return [];
    return window.speechSynthesis.getVoices()
      .filter((v) => {
        const lang = (v.lang || '').toLowerCase().replace('_', '-');
        const name = (v.name || '').toLowerCase();
        return lang.startsWith('ar') || /arabic|hamed|zariyah|shakir|naayf|tariq|salma/.test(name);
      })
      .sort((a, b) => getVoiceScore(a) - getVoiceScore(b));
  }

  function pickArabicVoice() {
    const list = getArabicVoices();
    if (!list.length) return null;
    if (state.arVoice) {
      const match = list.find((v) => v.name === state.arVoice);
      if (match) return match;
    }
    return list[0];
  }

  let currentArabicUtterance = null;
  const quotePlaylist = {
    active: false,
    ids: [],
    index: 0,
    timer: null,
  };

  function clearPlaylistTimer() {
    if (quotePlaylist.timer) {
      clearTimeout(quotePlaylist.timer);
      quotePlaylist.timer = null;
    }
  }

  function syncSpeakButtons() {
    const sc = state.speakingScope;
    const subBtn = document.getElementById('btnSpeakSubtopic');
    if (subBtn) {
      const on = Boolean(sc && sc.type === 'subtopic');
      subBtn.textContent = on ? '⏹ Henti Bacaan' : '🔊 Dengar Arab';
      subBtn.classList.toggle('active-toggle', on);
    }
    const dailyBtn = document.getElementById('btnSpeakDailyQuote');
    if (dailyBtn) {
      const qid = Number(dailyBtn.dataset.dailyQid);
      const on = Boolean(sc && sc.type === 'daily-quote' && sc.id === qid);
      dailyBtn.textContent = on ? '⏹ Henti' : '🔊 Arab';
      dailyBtn.classList.toggle('active-toggle', on);
    }
    document.querySelectorAll('[data-speak-page]').forEach((b) => {
      const on = Boolean(sc && sc.type === 'page' && Number(b.dataset.speakPage) === sc.id);
      b.textContent = on ? '⏹ Henti' : '🔊 Arab';
      b.classList.toggle('active-toggle', on);
    });
    document.querySelectorAll('[data-speak-q]').forEach((b) => {
      const qid = Number(b.dataset.speakQ);
      const on = Boolean(sc && sc.type === 'quote' && sc.id === qid);
      b.textContent = on ? '⏹ Henti' : '🔊 Dengar';
      b.classList.toggle('active-toggle', on);
    });
    document.querySelectorAll('.quote-card[data-quote-id]').forEach((card) => {
      const qid = Number(card.dataset.quoteId);
      const on = Boolean(sc && sc.type === 'quote' && sc.id === qid);
      card.classList.toggle('is-speaking', on);
    });
    updateQuotesPlaylistStatus();
  }

  const R2_AUDIO_BASE = 'https://pub-b787df2470f24616a37ee7897414a45b.r2.dev/07-manhajiah-tarbiah';
  let r2AudioKeys = new Set();
  const ttsAudio = new Audio();
  ttsAudio.preload = 'auto';

  function audioHashKey(raw) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim();
    let h1 = 0x811c9dc5;
    let h2 = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  async function loadR2AudioManifest() {
    try {
      const resp = await fetch(`${R2_AUDIO_BASE}/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) return;
      const payload = await resp.json();
      if (payload && Array.isArray(payload.keys)) {
        r2AudioKeys = new Set(payload.keys);
        renderVoiceBar();
      }
    } catch (_) {}
  }

  function stopR2Audio() {
    ttsAudio.onended = null;
    ttsAudio.onerror = null;
    try {
      ttsAudio.pause();
      if (ttsAudio.getAttribute('src')) {
        ttsAudio.removeAttribute('src');
        ttsAudio.load();
      }
    } catch (_) {}
  }

  function stopArabicSpeech() {
    clearPlaylistTimer();
    quotePlaylist.active = false;
    state.ttsSessionId++;
    state.speakingScope = null;
    currentArabicUtterance = null;
    stopR2Audio();
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
    syncSpeakButtons();
  }

  function isBasmalahText(text) {
    const plain = String(text || '').replace(ARABIC_DIACRITICS, '').replace(/[^\u0621-\u064A\s]/g, '').trim();
    return plain === 'بسم الله الرحمن الرحيم' || plain === 'بسم الله الرحمان الرحيم';
  }

  function cleanTtsArabic(raw, isOnlineNeural = false) {
    let s = String(raw || '')
      .replace(/[#*`>_~\[\]()﴿﴾«»•❏\u0640\u06D6-\u06ED\u06DD]/g, ' ')
      .replace(/\u0671/g, '\u0627')
      .replace(/إِلَ?\u0670ه/g, 'إِلَاه')
      .replace(/\u0649\u0670/g, '\u0649')
      .replace(/([\u064B-\u0650])\u0651/g, '\u0651$1')
      .replace(/\u0627\u0644\u0631\u0651\u064E\u062D\u0652\u0645\u064E?\u0670\u0646([\u064E\u064F\u0650]?)/g, isOnlineNeural ? 'الرَّحْمَن$1' : 'الرَّحْمَان$1')
      .replace(/\u064E?\u0670/g, '\u064E')
      .replace(/\u0627\u064B/g, '\u064B\u0627')
      .replace(/\.{2,}|—|–/g, '، ')
      .replace(/([،؛:؟!.])([^\s])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim();

    if (isBasmalahText(s)) {
      s = isOnlineNeural
        ? 'بِسْمِ اللَّهِ الرَّحْمَنِ الرَّحِيمْ.'
        : 'بِسْمِ اللَّهِ الرَّحْمَانِ الرَّحِيمْ.';
    }

    if (!isOnlineNeural) {
      s = s
        .replace(/\u0629\u064B(?=\s+[\u0621-\u064A])/g, '\u062A\u064B\u0627')
        .replace(/\u0629([\u064E\u064F\u0650\u064C\u064D])(?=\s+[\u0621-\u064A])/g, '\u062A$1');
    }
    return s;
  }

  function splitSpeechChunks(text, isOnlineNeural = false) {
    const clean = cleanTtsArabic(text, isOnlineNeural);
    if (!clean) return [];
    const parts = clean.split(/(?<=[.!?؟،:;])\s+/);
    const out = [];
    for (const p of parts) {
      if (p.length <= 155) {
        out.push(p);
      } else {
        let buf = '';
        for (const w of p.split(' ')) {
          if ((buf + ' ' + w).length > 150) {
            if (buf) out.push(buf.trim());
            buf = w;
          } else {
            buf = buf ? `${buf} ${w}` : w;
          }
        }
        if (buf) out.push(buf.trim());
      }
    }
    return out;
  }

  function stripArMarkdownForTts(md) {
    return String(md || '')
      .split(/\r?\n/)
      .filter((l) => !/^(?:#{1,4}\s*الهَو?َامِش|\(\d+\)\s|\[\d+\]\s)/.test(l.trim()))
      .join('\n');
  }

  function speakArabicTexts(texts, scope, onComplete = null) {
    const queue = [];
    const voice = pickArabicVoice();
    const isOnlineNeural = !!(voice && /online|natural/i.test(voice.name || ''));
    let hasR2 = false;
    for (const t of (texts || [])) {
      const k = audioHashKey(t);
      if (k && r2AudioKeys.has(k)) {
        hasR2 = true;
        queue.push({ audioUrl: `${R2_AUDIO_BASE}/${k}.mp3`, fallbackText: t });
      } else {
        splitSpeechChunks(t, isOnlineNeural).forEach((c) => queue.push({ text: c }));
      }
    }
    if (!hasR2 && !('speechSynthesis' in window)) {
      showToast('Pelayar ini tidak menyokong bacaan suara Arab.');
      return;
    }
    const synth = ('speechSynthesis' in window) ? window.speechSynthesis : null;
    const wasBusy = synth ? (synth.speaking || synth.pending) : false;
    clearPlaylistTimer();
    if (!quotePlaylist.active || scope?.type !== 'quote') {
      quotePlaylist.active = false;
    }
    state.ttsSessionId++;
    stopR2Audio();
    if (synth) {
      try { synth.cancel(); } catch {}
      try { if (synth.paused) synth.resume(); } catch {}
    }

    if (!queue.length) {
      state.speakingScope = null;
      syncSpeakButtons();
      showToast('Tiada teks Arab untuk dibacakan di sini.');
      return;
    }
    const myId = state.ttsSessionId;
    state.speakingScope = scope;
    syncSpeakButtons();

    let idx = 0;
    const next = () => {
      if (myId !== state.ttsSessionId || idx >= queue.length) {
        currentArabicUtterance = null;
        if (myId === state.ttsSessionId) {
          state.speakingScope = null;
          syncSpeakButtons();
          if (typeof onComplete === 'function') onComplete();
        }
        return;
      }
      const item = queue[idx++];
      if (item.audioUrl) {
        stopR2Audio();
        ttsAudio.src = item.audioUrl;
        ttsAudio.playbackRate = state.ttsRate || 0.95;
        ttsAudio.onended = () => { if (myId === state.ttsSessionId) next(); };
        ttsAudio.onerror = () => {
          if (myId !== state.ttsSessionId) return;
          const fb = item.fallbackText ? splitSpeechChunks(item.fallbackText, isOnlineNeural) : [];
          if (fb.length && synth && getArabicVoices().length) {
            queue.splice(idx, 0, ...fb.map((c) => ({ text: c })));
            next();
            return;
          }
          stopArabicSpeech();
          showToast('Gagal memuat audio Arab dari R2 — semak sambungan internet.');
        };
        const p = ttsAudio.play();
        if (p && typeof p.catch === 'function') p.catch(() => { if (ttsAudio.onerror) ttsAudio.onerror(); });
        return;
      }
      if (!synth) { stopArabicSpeech(); return; }
      const chunkText = item.text;
      const u = new SpeechSynthesisUtterance(chunkText);
      currentArabicUtterance = u;
      if (voice) u.voice = voice;
      u.lang = (voice && voice.lang) ? voice.lang : 'ar-SA';
      u.rate = isBasmalahText(chunkText) ? Math.min(state.ttsRate, 0.88) : state.ttsRate;
      u.onend = next;
      u.onerror = (e) => {
        if (currentArabicUtterance === u) currentArabicUtterance = null;
        if (myId !== state.ttsSessionId) return;
        if (e && (e.error === 'canceled' || e.error === 'interrupted')) return;
        stopArabicSpeech();
        showToast('Suara Arab gagal dimainkan. Guna Chrome, Firefox atau Edge (elak Samsung/Mi Browser) & aktifkan pek Arabic di Tetapan TTS telefon.');
      };
      try { if (synth.paused) synth.resume(); } catch {}
      synth.speak(u);
    };
    if (queue[0].audioUrl || !wasBusy) { next(); } else { setTimeout(next, 60); }
  }

  function getFilteredArabicQuoteIds() {
    const ids = [];
    document.querySelectorAll('.quote-card[data-quote-id][data-has-ar="1"]').forEach((el) => {
      ids.push(Number(el.dataset.quoteId));
    });
    if (ids.length) return ids;
    return state.quotes.filter((q) => q.arabic).map((q) => q.id);
  }

  function updateQuotesPlaylistStatus() {
    const playBtn = document.getElementById('btnPlayAllQuotes');
    const prevBtn = document.getElementById('btnPrevQuoteAudio');
    const nextBtn = document.getElementById('btnNextQuoteAudio');
    const statusEl = document.getElementById('quotePlayStatus');
    const total = getFilteredArabicQuoteIds().length;
    if (playBtn) {
      playBtn.textContent = quotePlaylist.active ? '⏹ Henti Bacaan' : `▶ Dengar Semua (${total})`;
      playBtn.classList.toggle('active-toggle', quotePlaylist.active);
    }
    if (prevBtn) prevBtn.disabled = !total;
    if (nextBtn) nextBtn.disabled = !total;
    if (statusEl) {
      if (quotePlaylist.active && quotePlaylist.ids.length) {
        const curQid = quotePlaylist.ids[quotePlaylist.index];
        statusEl.textContent = `Sedang membaca #${quotePlaylist.index + 1}/${quotePlaylist.ids.length} (Mutiara #${curQid})`;
      } else if (state.speakingScope?.type === 'quote') {
        statusEl.textContent = `Sedang membaca Mutiara #${state.speakingScope.id}`;
      } else {
        statusEl.textContent = `${total} mutiara bertasykil sedia dibaca`;
      }
    }
  }

  function playQuoteAtPlaylistIndex(idx) {
    if (!quotePlaylist.ids.length) return;
    const bounded = Math.max(0, Math.min(idx, quotePlaylist.ids.length - 1));
    quotePlaylist.index = bounded;
    const qid = quotePlaylist.ids[bounded];
    const qObj = state.quotes.find((x) => x.id === qid);
    if (!qObj || !qObj.arabic) {
      if (bounded + 1 < quotePlaylist.ids.length) {
        playQuoteAtPlaylistIndex(bounded + 1);
      } else {
        stopArabicSpeech();
      }
      return;
    }
    const card = document.querySelector(`.quote-card[data-quote-id="${qid}"]`);
    if (card) {
      try { card.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch {}
    }
    speakArabicTexts([qObj.arabic], { type: 'quote', id: qid }, () => {
      if (!quotePlaylist.active) return;
      const nextIdx = quotePlaylist.index + 1;
      if (nextIdx >= quotePlaylist.ids.length) {
        quotePlaylist.active = false;
        syncSpeakButtons();
        showToast('Selesai membacakan semua mutiara hikmah pilihan.');
        return;
      }
      clearPlaylistTimer();
      quotePlaylist.timer = setTimeout(() => {
        if (quotePlaylist.active) playQuoteAtPlaylistIndex(nextIdx);
      }, 650);
    });
  }

  function startQuotesPlaylist(startFromQid = null) {
    const ids = getFilteredArabicQuoteIds();
    if (!ids.length) {
      showToast('Tiada teks Arab mutiara hikmah ditemui.');
      return;
    }
    quotePlaylist.ids = ids;
    const startIdx = startFromQid !== null ? Math.max(0, ids.indexOf(startFromQid)) : 0;
    quotePlaylist.active = true;
    playQuoteAtPlaylistIndex(startIdx);
  }

  function buildVoiceAndRateSelectHtml(voices, chosen, prefix) {
    const vOpts = voices.length
      ? voices.map((v) => {
          const label = v.name.replace(/Microsoft |Online \(Natural\) - /g, '');
          const sel = chosen && v.name === chosen.name ? 'selected' : '';
          return `<option value="${escHtml(v.name)}" ${sel}>${escHtml(label)} (${escHtml(v.lang)})</option>`;
        }).join('')
      : `<option value="">Audio Awan R2 (Hamed ar-SA · ${r2AudioKeys.size} segmen)</option>`;
    const rOpts = [0.85, 0.95, 1.1].map((r) =>
      `<option value="${r}" ${state.ttsRate === r ? 'selected' : ''}>${r === 0.85 ? 'Perlahan' : r === 0.95 ? 'Biasa' : 'Pantas'} (${r}x)</option>`
    ).join('');
    return `
      <span>🎙️ <strong>Suara Arab:</strong></span>
      <select id="${prefix}Voice" aria-label="Pilih suara Arab">${vOpts}</select>
      <select id="${prefix}Rate" aria-label="Kelajuan bacaan">${rOpts}</select>
    `;
  }

  function wireVoiceSelectPair(prefix) {
    document.getElementById(`${prefix}Voice`)?.addEventListener('change', (e) => {
      state.arVoice = e.target.value;
      writeLS(STORAGE_KEYS.AR_VOICE, state.arVoice);
      const other = prefix === 'selAr' ? 'selQuotes' : 'selAr';
      const oEl = document.getElementById(`${other}Voice`);
      if (oEl) oEl.value = state.arVoice;
    });
    document.getElementById(`${prefix}Rate`)?.addEventListener('change', (e) => {
      state.ttsRate = Number(e.target.value) || 0.95;
      writeLS(STORAGE_KEYS.TTS_RATE, String(state.ttsRate));
      const other = prefix === 'selAr' ? 'selQuotes' : 'selAr';
      const oEl = document.getElementById(`${other}Rate`);
      if (oEl) oEl.value = String(state.ttsRate);
      if (ttsAudio && !ttsAudio.paused) ttsAudio.playbackRate = state.ttsRate;
    });
  }

  function renderVoiceBar() {
    const readerBar = document.getElementById('arVoiceBar');
    const quotesBar = document.getElementById('quotesVoiceBar');
    const supported = 'speechSynthesis' in window;
    const hasR2 = r2AudioKeys.size > 0;
    const voices = supported ? getArabicVoices() : [];
    const chosen = supported ? pickArabicVoice() : null;

    if (readerBar) {
      if (!supported && !hasR2) {
        readerBar.hidden = true;
      } else {
        readerBar.hidden = false;
        if (!voices.length && !hasR2) {
          readerBar.innerHTML = '<span>ℹ️ Tip Bacaan Arab: Guna pelayar <strong>Chrome</strong>, <strong>Firefox</strong> atau <strong>Edge</strong> (elak <em>Samsung / Mi Browser</em>) &amp; pasang pek bahasa <em>Arabic</em> di Tetapan TTS telefon.</span>';
        } else {
          readerBar.innerHTML = buildVoiceAndRateSelectHtml(voices, chosen, 'selAr');
          wireVoiceSelectPair('selAr');
        }
      }
    }

    if (quotesBar) {
      if (!supported && !hasR2) {
        quotesBar.hidden = true;
      } else {
        quotesBar.hidden = false;
        const playlistHtml = `
          <div class="voice-playlist-controls">
            <button type="button" class="btn" id="btnPrevQuoteAudio" title="Mutiara sebelumnya" style="padding:4px 9px;font-size:0.78rem;">⏮</button>
            <button type="button" class="btn btn-primary" id="btnPlayAllQuotes" style="padding:4px 12px;font-size:0.78rem;">▶ Dengar Semua</button>
            <button type="button" class="btn" id="btnNextQuoteAudio" title="Mutiara seterusnya" style="padding:4px 9px;font-size:0.78rem;">⏭</button>
          </div>
          <span class="quote-audio-status" id="quotePlayStatus"></span>
        `;
        const voiceHtml = (voices.length || hasR2)
          ? buildVoiceAndRateSelectHtml(voices, chosen, 'selQuotes')
          : '<span>ℹ️ Tip: Guna Chrome, Firefox atau Edge (elak Samsung/Mi Browser) &amp; aktifkan suara Arab di Tetapan TTS.</span>';
        quotesBar.innerHTML = `${playlistHtml} ${voiceHtml}`;
        if (voices.length || hasR2) wireVoiceSelectPair('selQuotes');
        document.getElementById('btnPlayAllQuotes')?.addEventListener('click', () => {
          if (quotePlaylist.active || state.speakingScope?.type === 'quote') {
            stopArabicSpeech();
          } else {
            startQuotesPlaylist();
          }
        });
        document.getElementById('btnPrevQuoteAudio')?.addEventListener('click', () => {
          const ids = getFilteredArabicQuoteIds();
          if (!ids.length) return;
          quotePlaylist.ids = ids;
          const prevIdx = quotePlaylist.active ? Math.max(0, quotePlaylist.index - 1) : 0;
          quotePlaylist.active = true;
          playQuoteAtPlaylistIndex(prevIdx);
        });
        document.getElementById('btnNextQuoteAudio')?.addEventListener('click', () => {
          const ids = getFilteredArabicQuoteIds();
          if (!ids.length) return;
          quotePlaylist.ids = ids;
          const nextIdx = quotePlaylist.active ? Math.min(ids.length - 1, quotePlaylist.index + 1) : 0;
          quotePlaylist.active = true;
          playQuoteAtPlaylistIndex(nextIdx);
        });
        updateQuotesPlaylistStatus();
      }
    }
  }

  // --- Toast Helper ---
  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // --- Dark Mode Toggle (Modern Web Guidance: dark-mode-toggle) ---
  function initThemeToggle() {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const btn = document.getElementById('btnThemeToggle');

    function applyMeta(val) {
      if (meta) meta.content = val || 'light dark';
    }

    function getSystemScheme() {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }

    if (btn) {
      btn.addEventListener('click', () => {
        const stored = readLS(STORAGE_KEYS.COLOR_SCHEME);
        const sys = getSystemScheme();
        const currentRendered = stored === 'light' || stored === 'dark' ? stored : sys;
        const target = currentRendered === 'dark' ? 'light' : 'dark';
        if (target === sys) {
          writeLS(STORAGE_KEYS.COLOR_SCHEME, null);
          applyMeta('light dark');
          showToast('Tema mengikut sistem peranti');
        } else {
          writeLS(STORAGE_KEYS.COLOR_SCHEME, target);
          applyMeta(target);
          showToast(target === 'dark' ? 'Mod Gelap diaktifkan' : 'Mod Cerah diaktifkan');
        }
      });
    }

    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEYS.COLOR_SCHEME) {
        applyMeta(e.newValue ?? 'light dark');
      }
    });
  }

  // --- Native <dialog> Helper + closedby Fallback (Modern Web Guidance: dialog) ---
  function initDialogFallback() {
    const dialog = document.getElementById('appDialog');
    if (!dialog) return;

    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }

  function openDialog(title, htmlContent) {
    const dialog = document.getElementById('appDialog');
    const titleEl = document.getElementById('dialogTitle');
    const bodyEl = document.getElementById('dialogBody');
    if (!dialog || !titleEl || !bodyEl) return;
    titleEl.textContent = title;
    bodyEl.innerHTML = htmlContent;
    bodyEl.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
  }

  // --- HTML Escaping & Rich Scholarly Markdown Renderer ---
  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInline(raw, pageFootnotes = []) {
    // Strip any stray raw HTML break/div tags defensively before escaping
    let cleanRaw = String(raw)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?div[^>]*>/gi, '');

    let s = escHtml(cleanRaw);

    // Extract interactive footnote pills [1], [2], [*], [^1] into placeholders BEFORE italic parsing
    // so [*] inside an italicized quote (*... [*] ...*) never breaks italic matching
    const fnPills = [];
    if (pageFootnotes && pageFootnotes.length > 0) {
      const refMap = new Map(pageFootnotes.map((f) => [String(f.ref), f]));
      s = s.replace(/\[(\^)?(\*|\d+)\]/g, (match, caret, num) => {
        if (refMap.has(num)) {
          const idx = fnPills.length;
          fnPills.push(`<button type="button" class="fn-ref" data-fn-ref="${escHtml(num)}" title="Lihat Nota Kaki [${escHtml(num)}]">${escHtml(num)}</button>`);
          return `@@FNPILL_${idx}@@`;
        }
        return match;
      });
    }

    // Bold-italic, bold, italic, code
    s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(?<!\*)\*(?!\*)([^*]+?)\*(?!\*)/g, '<em>$1</em>');
    s = s.replace(/`([^`]+?)`/g, '<code>$1</code>');

    // Restore footnote pills
    if (fnPills.length > 0) {
      s = s.replace(/@@FNPILL_(\d+)@@/g, (_, idx) => fnPills[Number(idx)]);
    }
    return s;
  }

  function renderMermaidOffline(code) {
    // Parse nodes like A["Text"] or A[Text] --> B[Text] cleanly into a readable visual card
    const labels = [];
    const reNode = /\[(?:"([^"]+)"|([^\]]+))\]/g;
    let m;
    while ((m = reNode.exec(code)) !== null) {
      const txt = (m[1] || m[2] || '').replace(/<br\s*\/?>/gi, ' — ').trim();
      if (txt && !labels.includes(txt)) labels.push(txt);
    }
    const itemsHtml = labels.length
      ? labels.map((lb, idx) => `<div class="mermaid-step-pill">${idx + 1}. ${escHtml(lb)}</div>`).join('<span aria-hidden="true">→</span>')
      : `<pre style="white-space:pre-wrap;font-size:0.84rem;margin:0;">${escHtml(code)}</pre>`;
    return `<div class="mermaid-fallback-box"><div class="mermaid-fallback-title">📊 Rajah Aliran Manhaj</div><div class="mermaid-flow-steps">${itemsHtml}</div></div>`;
  }

  function renderMarkdown(md, pageFootnotes = []) {
    if (!md) return '';
    // Strip harmless raw HTML wrappers & GitHub alert directives defensively
    let cleaned = md
      .replace(/<div[^>]*>/gi, '')
      .replace(/<\/div>/gi, '')
      .replace(/^\s*<br\s*\/?>\s*$/gim, '')
      .replace(/^\s*>\s*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/gim, '');

    // Extract mermaid code blocks first
    const mermaidBlocks = [];
    cleaned = cleaned.replace(/```mermaid\s*([\s\S]*?)```/gi, (_, code) => {
      const token = `@@MERMAID_${mermaidBlocks.length}@@`;
      mermaidBlocks.push(renderMermaidOffline(code.trim()));
      return `\n${token}\n`;
    });

    const lines = cleaned.split(/\r?\n/);
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line || line === '---') {
        i++;
        continue;
      }

      // Mermaid placeholder
      const mm = line.match(/^@@MERMAID_(\d+)@@$/);
      if (mm) {
        out.push(mermaidBlocks[Number(mm[1])]);
        i++;
        continue;
      }

      // Headings (H1–H4 cleanly rendered without leaking raw '#')
      const hm = line.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const lvl = Math.min(4, Math.max(2, hm[1].length));
        out.push(`<h${lvl}>${formatInline(hm[2], pageFootnotes)}</h${lvl}>`);
        i++;
        continue;
      }

      // Poetry pair detection: **Arabic line** immediately followed by *Malay translation*
      if (
        line.startsWith('**') && line.endsWith('**') &&
        /[\u0600-\u06FF]/.test(line) &&
        i + 1 < lines.length &&
        lines[i + 1].trim().startsWith('*') && lines[i + 1].trim().endsWith('*') &&
        !lines[i + 1].trim().startsWith('**')
      ) {
        const arText = line.slice(2, -2).trim();
        const msText = lines[i + 1].trim().slice(1, -1).trim();
        out.push(
          `<div class="poetry-pair">` +
          `<div class="poetry-ar" dir="rtl">${escHtml(arText)}</div>` +
          `<div class="poetry-ms">${formatInline(msText, pageFootnotes)}</div>` +
          `</div>`
        );
        i += 2;
        continue;
      }

      // Blockquote (Quran, Hadith, highlights)
      if (line.startsWith('>')) {
        const bqLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          bqLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i++;
        }
        const bqHtml = bqLines
          .filter(Boolean)
          .map((bl) => {
            if (/^[\uFD3E\uFD3F«﴿]/.test(bl) || (/[\u0600-\u06FF]{8,}/.test(bl) && !/[a-zA-Z]{4,}/.test(bl))) {
              return `<span class="ar-inline-block" dir="rtl">${escHtml(bl)}</span>`;
            }
            return `<p>${formatInline(bl, pageFootnotes)}</p>`;
          })
          .join('');
        out.push(`<blockquote>${bqHtml}</blockquote>`);
        continue;
      }

      // Markdown table
      if (line.includes('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
        const tblLines = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          tblLines.push(lines[i].trim());
          i++;
        }
        const rows = tblLines
          .map((r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
          .filter((cells) => !cells.every((c) => /^:?-{2,}:?$/.test(c)));
        if (rows.length) {
          const head = `<thead><tr>${rows[0].map((c) => `<th>${formatInline(c, pageFootnotes)}</th>`).join('')}</tr></thead>`;
          const body = `<tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${formatInline(c, pageFootnotes)}</td>`).join('')}</tr>`).join('')}</tbody>`;
          out.push(`<table>${head}${body}</table>`);
        }
        continue;
      }

      // Unordered list
      if (/^[-•*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-•*]\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(lines[i].trim().replace(/^[-•*]\s+/, ''), pageFootnotes)}</li>`);
          i++;
        }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(`<li>${formatInline(lines[i].trim().replace(/^\d+\.\s+/, ''), pageFootnotes)}</li>`);
          i++;
        }
        out.push(`<ol>${items.join('')}</ol>`);
        continue;
      }

      // Standalone Arabic Quranic / Hadith line
      if (/^[﴿«]/.test(line) && /[\u0600-\u06FF]/.test(line)) {
        out.push(`<blockquote><span class="ar-inline-block" dir="rtl">${escHtml(line)}</span></blockquote>`);
        i++;
        continue;
      }

      // Standard paragraph (join consecutive plain lines until blank/block)
      const pLines = [line];
      i++;
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        !/^(#{1,4}\s|>|[-•*]\s|\d+\.\s|---|@@MERMAID_|\*\*.*[\u0600-\u06FF].*\*\*$)/.test(lines[i].trim())
      ) {
        pLines.push(lines[i].trim());
        i++;
      }
      out.push(`<p>${formatInline(pLines.join(' '), pageFootnotes)}</p>`);
    }

    return out.join('\n');
  }

  function renderArabicMd(md, showTasykil) {
    if (!md) return '<p style="direction:ltr;text-align:left;color:var(--text-muted);font-family:inherit;font-size:0.9rem;">Matan Arab halaman ini tidak tersedia.</p>';
    let txt = showTasykil ? md : md.replace(ARABIC_DIACRITICS, '');
    // Safety cleanup of any leftover HTML/box artifacts
    txt = txt.replace(/<\/?sup>/gi, '').replace(/❏\s*/g, '');

    function fmtArInline(s) {
      let out = escHtml(s);
      out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      // Strip any stray italic markers around Arabic (Arabic script stays upright for crisp tashkil)
      out = out.replace(/(?<!\*)\*(?!\*)([^*]+?)\*(?!\*)/g, '$1');
      // Highlight Quranic verses in emerald/gold
      out = out.replace(/(﴿[^﴾]+﴾)/g, '<span class="quran-verse">$1</span>');
      return out;
    }

    const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l !== '---');
    const html = [];
    let inFootnotes = false;

    for (const l of lines) {
      if (/^#{1,4}\s+/.test(l)) {
        const heading = l.replace(/^#{1,4}\s+/, '').trim();
        if (heading.includes('الهوامش') || heading.includes('الهَوَامِش')) {
          inFootnotes = true;
          html.push(`<div class="ar-fn-heading">${fmtArInline(heading)}</div>`);
        } else {
          inFootnotes = false;
          html.push(`<h4>${fmtArInline(heading)}</h4>`);
        }
        continue;
      }
      if (l.startsWith('>')) {
        const qTxt = l.replace(/^>\s*/, '').trim();
        if (qTxt) html.push(`<div class="ar-quote-block">${fmtArInline(qTxt)}</div>`);
        continue;
      }
      if (/^[•\-]\s+/.test(l)) {
        html.push(`<p class="ar-bullet-p">${fmtArInline(l)}</p>`);
        continue;
      }
      if (inFootnotes || /^\(\d+\)\s/.test(l) || /^\[\d+\]\s/.test(l)) {
        html.push(`<p class="ar-fn-line">${fmtArInline(l)}</p>`);
        continue;
      }
      html.push(`<p>${fmtArInline(l)}</p>`);
    }
    return html.join('');
  }

  // --- Mobile & Tablet Drawer Controller ---
  const mobileMq = window.matchMedia('(max-width: 1024px)');
  let lastSidebarTrigger = null;

  function setOutsideDrawerInert(isInert) {
    ['header.topbar', 'nav.nav-tabs', 'main.app-main', 'footer.site-footer'].forEach((sel) => {
      const el = document.querySelector(sel);
      if (el) el.inert = isInert;
    });
  }

  function syncSidebarMount() {
    const sidebar = document.getElementById('readerSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    const layout = document.querySelector('#view-pembaca .reader-layout');
    const contentArea = document.querySelector('#view-pembaca .reader-content-area');
    if (!sidebar || !backdrop || !layout || !contentArea) return;

    if (mobileMq.matches) {
      if (sidebar.parentElement !== document.body) {
        document.body.appendChild(backdrop);
        document.body.appendChild(sidebar);
      }
      sidebar.setAttribute('role', 'dialog');
      if (!sidebar.classList.contains('mobile-open')) sidebar.inert = true;
    } else {
      closeMobileSidebar(false);
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      sidebar.inert = false;
      if (sidebar.parentElement !== layout) {
        layout.insertBefore(sidebar, contentArea);
        layout.insertBefore(backdrop, contentArea);
      }
    }
  }

  function syncDrawerTriggerStates(isOpen) {
    ['headerMenuBtn', 'btnToggleSidebar'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
  }

  function openMobileSidebar(triggerEl) {
    const sidebar = document.getElementById('readerSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    const closeBtn = document.getElementById('closeSidebarBtn');
    if (!sidebar || !backdrop) return;
    if (triggerEl instanceof Element) lastSidebarTrigger = triggerEl;
    if (mobileMq.matches) syncSidebarMount();
    sidebar.inert = false;
    sidebar.classList.add('mobile-open');
    backdrop.classList.remove('hidden');
    if (mobileMq.matches) {
      sidebar.setAttribute('aria-modal', 'true');
      setOutsideDrawerInert(true);
      document.body.classList.add('drawer-open');
    }
    syncDrawerTriggerStates(true);
    if (closeBtn) closeBtn.focus();
  }

  function closeMobileSidebar(restoreFocus = true) {
    const sidebar = document.getElementById('readerSidebar');
    const backdrop = document.getElementById('sidebarBackdrop');
    if (!sidebar || !backdrop) return;
    const wasOpen = sidebar.classList.contains('mobile-open');
    sidebar.classList.remove('mobile-open');
    sidebar.removeAttribute('aria-modal');
    backdrop.classList.add('hidden');
    setOutsideDrawerInert(false);
    document.body.classList.remove('drawer-open');
    if (mobileMq.matches) sidebar.inert = true;
    syncDrawerTriggerStates(false);
    const targetBtn = (lastSidebarTrigger && document.contains(lastSidebarTrigger))
      ? lastSidebarTrigger
      : (document.getElementById('headerMenuBtn') || document.getElementById('btnToggleSidebar'));
    if (wasOpen && restoreFocus && targetBtn && mobileMq.matches) {
      targetBtn.focus();
    }
  }

  function setupDrawerSwipeGesture() {
    const sidebar = document.getElementById('readerSidebar');
    if (!sidebar) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    sidebar.addEventListener('touchstart', (e) => {
      if (!mobileMq.matches || !sidebar.classList.contains('mobile-open') || e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    }, { passive: true });
    sidebar.addEventListener('touchend', (e) => {
      if (!tracking || e.changedTouches.length !== 1) return;
      tracking = false;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (dx < -56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        closeMobileSidebar(true);
      }
    }, { passive: true });
  }

  // --- View Switching ---
  function switchView(viewName) {
    stopArabicSpeech();
    state.currentView = viewName;
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });
    document.querySelectorAll('.drawer-tab-btn').forEach((btn) => {
      const active = btn.dataset.view === viewName;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    if (viewName === 'penanda') {
      renderBookmarksView();
      renderFootnotesIndex('');
    }
    if (viewName === 'carian' && !state.searchIndex) {
      loadSearchIndex();
    }
    if (viewName === 'kuiz') {
      renderQuizTab();
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // --- Render Beranda ---
  function renderBeranda() {
    const m = state.manifest;
    if (!m) return;

    // Chapters grid
    const grid = document.getElementById('chaptersGrid');
    grid.innerHTML = m.chapters
      .map((ch) => `
        <button type="button" class="chapter-card" data-open-chapter="${ch.id}">
          <div class="chapter-card-top">
            <span class="ch-num">${ch.number === '00' ? '✦ MUKADIMAH' : ch.number === '13' ? '۞ KHĀTIMAH' : 'BAB ' + ch.number}</span>
            <span class="ch-pages">MS ${ch.pageStart} – ${ch.pageEnd}</span>
          </div>
          <div class="ch-ar" dir="rtl">${escHtml(ch.arabicTitle)}</div>
          <h3 class="ch-title">${escHtml(ch.title)}</h3>
          <p class="ch-desc">${escHtml(ch.description)}</p>
          <div class="ch-footer">
            <span>${ch.pagesCount} halaman • ~${ch.readingMinutes} min</span>
            <span>${ch.footnotesCount ? ch.footnotesCount + ' nota kaki' : ch.badge}</span>
          </div>
        </button>
      `)
      .join('');

    grid.querySelectorAll('[data-open-chapter]').forEach((btn) => {
      btn.addEventListener('click', () => openChapter(btn.dataset.openChapter));
    });

    // Spotlight Quote (deterministic daily pick with shuffle button)
    renderDailyQuote();
    updateResumeUI();
  }

  function renderDailyQuote(forcedIdx = null) {
    if (!state.quotes.length) return;
    const dayIdx = forcedIdx !== null ? forcedIdx : (Math.floor(Date.now() / 86400000) % state.quotes.length);
    const q = state.quotes[dayIdx];
    const body = document.getElementById('dailyQuoteBody');
    body.innerHTML = `
      ${q.arabic ? `<div class="quote-ar" dir="rtl" style="font-size:1.18rem;margin-bottom:6px;">${escHtml(q.arabic)}</div>` : ''}
      <p style="margin:0 0 10px;font-size:0.93rem;color:var(--text-body);">“${escHtml(q.quote)}”</p>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:0.8rem;color:var(--text-muted);">
        <span><strong>${escHtml(q.chapter)}</strong> • MS ${q.page}</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${q.arabic ? `<button type="button" class="btn" id="btnSpeakDailyQuote" data-daily-qid="${q.id}" style="padding:4px 10px;font-size:0.78rem;">🔊 Arab</button>` : ''}
          <button type="button" class="btn" id="btnNextDailyQuote" style="padding:4px 10px;font-size:0.78rem;">↻ Lain</button>
          <button type="button" class="btn btn-primary" id="btnGotoDailyQuote" style="padding:4px 10px;font-size:0.78rem;">Buka MS ${q.page}</button>
        </div>
      </div>
    `;
    document.getElementById('btnSpeakDailyQuote')?.addEventListener('click', () => {
      if (state.speakingScope?.type === 'daily-quote' && state.speakingScope.id === q.id) {
        stopArabicSpeech();
        return;
      }
      if (q.arabic) speakArabicTexts([q.arabic], { type: 'daily-quote', id: q.id });
    });
    document.getElementById('btnNextDailyQuote')?.addEventListener('click', () => {
      stopArabicSpeech();
      renderDailyQuote((dayIdx + 1) % state.quotes.length);
    });
    document.getElementById('btnGotoDailyQuote')?.addEventListener('click', () => {
      openChapter(q.cid, q.page);
    });
  }

  function updateResumeUI() {
    const saved = readLS(STORAGE_KEYS.LAST_READ);
    const btnHero = document.getElementById('btnResumeHero');
    const statusBody = document.getElementById('resumeStatusBody');
    if (!saved || !state.manifest) return;
    try {
      const { cid, page } = JSON.parse(saved);
      const ch = state.manifest.chapters.find((c) => c.id === cid);
      if (!ch) return;
      if (btnHero) {
        btnHero.hidden = false;
        btnHero.textContent = `▶ Sambung (${ch.title.split(':')[0]} • MS ${page})`;
        btnHero.onclick = () => openChapter(cid, page);
      }
      if (statusBody) {
        statusBody.innerHTML = `
          <p style="margin:0 0 10px;font-size:0.9rem;color:var(--text-body);">
            Bacaan terakhir anda: <strong>${escHtml(ch.title)}</strong> (Halaman Buku <strong>MS ${page}</strong>).
          </p>
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            <button type="button" class="btn btn-primary" id="btnResumeCard">▶ Sambung MS ${page}</button>
            <button type="button" class="btn" id="btnQuickBookmarks2">★ Penanda (${state.bookmarks.length})</button>
          </div>
        `;
        document.getElementById('btnResumeCard')?.addEventListener('click', () => openChapter(cid, page));
        document.getElementById('btnQuickBookmarks2')?.addEventListener('click', () => switchView('penanda'));
      }
    } catch {}
  }

  // --- Reader Engine ---
  async function loadChapterData(cid) {
    if (state.chapterCache.has(cid)) return state.chapterCache.get(cid);
    const res = await fetch(`./data/chapters/${cid}.json`);
    if (!res.ok) throw new Error('Gagal memuatkan bab');
    const data = await res.json();
    state.chapterCache.set(cid, data);
    return data;
  }

  function getChapterSections(ch) {
    if (ch && Array.isArray(ch.sections) && ch.sections.length > 0) {
      return ch.sections;
    }
    if (!ch || !ch.pages || !ch.pages.length) return [];
    return [{
      id: 0,
      title: ch.title,
      pageStart: ch.pages[0].page,
      pageEnd: ch.pages[ch.pages.length - 1].page,
      pagesCount: ch.pages.length,
    }];
  }

  function findSectionIndexForPage(ch, pageNum) {
    const sections = getChapterSections(ch);
    const num = Number(pageNum);
    const found = sections.findIndex((s) => num >= s.pageStart && num <= s.pageEnd);
    return found >= 0 ? found : 0;
  }

  function switchSidebarTab(tabName) {
    state.sidebarTab = tabName === 'chapters' ? 'chapters' : 'subtopics';
    const subWrap = document.getElementById('sidebarSubtopicsWrap');
    const chWrap = document.getElementById('sidebarChaptersWrap');
    if (subWrap) subWrap.hidden = state.sidebarTab !== 'subtopics';
    if (chWrap) chWrap.hidden = state.sidebarTab !== 'chapters';
    document.querySelectorAll('.sidebar-tab-btn[data-side-tab]').forEach((b) => {
      const isAct = b.dataset.sideTab === state.sidebarTab;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
  }

  function selectSubtopicSection(ch, secIdx, scrollToTop = true) {
    const sections = getChapterSections(ch);
    if (!sections.length) return;
    const clamped = Math.max(0, Math.min(sections.length - 1, Number(secIdx) || 0));
    state.currentSectionIdx = clamped;
    state.focusMode = 'subtopic';
    writeLS(STORAGE_KEYS.FOCUS_MODE, 'subtopic');

    renderSidebar(ch.id, ch);
    renderSubtopicFocusBar(ch);
    renderChapterPages(ch);
    renderChapterPager(ch);

    const activeSec = sections[clamped];
    writeLS(STORAGE_KEYS.LAST_READ, JSON.stringify({ cid: ch.id, page: activeSec.pageStart }));
    updateResumeUI();

    if (scrollToTop) {
      const focusBar = document.getElementById('subtopicFocusBar');
      const stickyBar = document.querySelector('.nav-tabs') || document.querySelector('.topbar');
      const stickyH = stickyBar ? Math.max(0, stickyBar.getBoundingClientRect().bottom) : 118;
      if (focusBar && !focusBar.hidden) {
        const topY = focusBar.getBoundingClientRect().top + window.scrollY - stickyH - 12;
        window.scrollTo({ top: Math.max(0, topY), behavior: 'instant' });
      } else {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    }
  }

  function renderSidebar(activeCid, chapterData) {
    const sections = getChapterSections(chapterData);

    // Update tab label with subtopic count
    const tabSubBtn = document.getElementById('btnSideTabSubtopics');
    if (tabSubBtn) {
      tabSubBtn.textContent = `📑 Subtajuk (${sections.length})`;
    }
    const subHeading = document.getElementById('sidebarSubtopicsHeading');
    if (subHeading) {
      subHeading.textContent = `Subtajuk • ${chapterData.title.split(':')[0]}`;
    }

    // Subtopics FIRST (at the top of sidebar!)
    const subDiv = document.getElementById('sidebarSubtopics');
    if (subDiv) {
      subDiv.innerHTML = sections
        .map((sec, idx) => {
          const isAct = state.focusMode === 'subtopic' && idx === state.currentSectionIdx;
          const msRange = sec.pageStart === sec.pageEnd ? `MS ${sec.pageStart}` : `MS ${sec.pageStart}–${sec.pageEnd}`;
          return `
            <button type="button" class="subtopic-link ${isAct ? 'active' : ''}" data-sec-idx="${idx}" ${isAct ? 'aria-current="true"' : ''}>
              <span class="subtopic-num">${String(idx + 1).padStart(2, '0')}</span>
              <span>
                <span>${escHtml(sec.title)}</span>
                <span class="subtopic-meta">${msRange} • ${sec.pagesCount} halaman</span>
              </span>
            </button>
          `;
        })
        .join('');
      subDiv.querySelectorAll('[data-sec-idx]').forEach((b) => {
        b.addEventListener('click', () => {
          closeMobileSidebar(false);
          selectSubtopicSection(chapterData, Number(b.dataset.secIdx), true);
        });
      });
    }

    // 14 Chapters list (accessible via the 14 Bab tab)
    const ul = document.getElementById('sidebarChapters');
    if (ul) {
      ul.innerHTML = state.manifest.chapters
        .map((c) => `
          <li>
            <button type="button" class="sidebar-item ${c.id === activeCid ? 'active' : ''}" data-side-ch="${c.id}">
              <span>${escHtml(c.title)}</span>
              <span style="font-size:0.74rem;opacity:0.75;flex-shrink:0;">MS ${c.pageStart}</span>
            </button>
          </li>
        `)
        .join('');
      ul.querySelectorAll('[data-side-ch]').forEach((b) => {
        b.addEventListener('click', () => {
          closeMobileSidebar(false);
          switchSidebarTab('subtopics');
          openChapter(b.dataset.sideCh);
        });
      });
    }

    switchSidebarTab(state.sidebarTab);
  }

  function renderSubtopicFocusBar(ch) {
    const bar = document.getElementById('subtopicFocusBar');
    if (!bar) return;
    const sections = getChapterSections(ch);
    if (!sections.length) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;

    const isFocused = state.focusMode === 'subtopic';
    const secIdx = Math.max(0, Math.min(sections.length - 1, state.currentSectionIdx));
    const sec = sections[secIdx];
    const msRange = sec.pageStart === sec.pageEnd ? `MS ${sec.pageStart}` : `MS ${sec.pageStart} – ${sec.pageEnd}`;

    bar.innerHTML = `
      <div class="focus-bar-top">
        <span class="focus-bar-badge">
          ${isFocused
            ? `🎯 Fokus Subtajuk ${secIdx + 1} / ${sections.length} • ${msRange} (${sec.pagesCount} halaman)`
            : `📜 Paparan Semua Halaman Bab • MS ${ch.pageStart} – ${ch.pageEnd} (${ch.pagesCount} halaman)`}
        </span>
        <div class="mode-switch" role="group" aria-label="Mod Paparan Halaman">
          <button type="button" class="mode-btn ${isFocused ? 'active' : ''}" data-focus-mode="subtopic">🎯 Fokus Subtajuk</button>
          <button type="button" class="mode-btn ${!isFocused ? 'active' : ''}" data-focus-mode="all">📜 Semua (${ch.pagesCount} MS)</button>
        </div>
      </div>
      ${isFocused ? `<h2 class="focus-bar-title">${escHtml(sec.title)}</h2>` : ''}
      <div class="focus-bar-controls">
        <label for="subtopicQuickSelect" class="sr-only">Pilih subtajuk bab ini</label>
        <select id="subtopicQuickSelect" class="focus-select">
          ${sections.map((s, i) => {
            const rng = s.pageStart === s.pageEnd ? `MS ${s.pageStart}` : `MS ${s.pageStart}–${s.pageEnd}`;
            return `<option value="${i}" ${i === secIdx ? 'selected' : ''}>${String(i + 1).padStart(2, '0')}. ${escHtml(s.title)} (${rng})</option>`;
          }).join('')}
        </select>
        ${isFocused && sections.length > 1 ? `
          <div class="focus-nav-btns">
            <button type="button" class="btn" id="btnFocusPrev" ${secIdx <= 0 ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}>‹ Sebelum</button>
            <button type="button" class="btn btn-primary" id="btnFocusNext" ${secIdx >= sections.length - 1 ? 'disabled style="opacity:0.45;cursor:not-allowed;"' : ''}>Seterusnya ›</button>
          </div>
        ` : ''}
      </div>
    `;

    bar.querySelectorAll('[data-focus-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.focusMode;
        if (nextMode === state.focusMode) return;
        state.focusMode = nextMode;
        writeLS(STORAGE_KEYS.FOCUS_MODE, nextMode);
        renderSidebar(ch.id, ch);
        renderSubtopicFocusBar(ch);
        renderChapterPages(ch);
        renderChapterPager(ch);
        showToast(nextMode === 'subtopic' ? 'Mod Fokus Subtajuk diaktifkan (skrol ringkas)' : `Memaparkan semua ${ch.pagesCount} halaman bab`);
      });
    });

    const sel = document.getElementById('subtopicQuickSelect');
    sel?.addEventListener('change', (e) => {
      selectSubtopicSection(ch, Number(e.target.value), true);
    });

    document.getElementById('btnFocusPrev')?.addEventListener('click', () => {
      if (secIdx > 0) selectSubtopicSection(ch, secIdx - 1, true);
    });
    document.getElementById('btnFocusNext')?.addEventListener('click', () => {
      if (secIdx < sections.length - 1) selectSubtopicSection(ch, secIdx + 1, true);
    });
  }

  async function openChapter(cid, targetPage = null) {
    state.currentChapterId = cid;
    switchView('pembaca');

    const container = document.getElementById('readerPagesContainer');
    container.innerHTML = '<div class="page-card"><div class="page-body">Memuatkan kandungan bab...</div></div>';

    try {
      const ch = await loadChapterData(cid);
      const sections = getChapterSections(ch);
      state.currentSectionIdx = targetPage ? findSectionIndexForPage(ch, targetPage) : 0;
      state.sidebarTab = 'subtopics';

      renderSidebar(cid, ch);

      // Chapter Header
      const headerEl = document.getElementById('readerChapterHeader');
      headerEl.innerHTML = `
        <div class="ch-ar-lg" dir="rtl">${escHtml(ch.arabicTitle)}</div>
        <h1>${escHtml(ch.title)}</h1>
        <div class="chapter-header-meta">
          <span>📄 Halaman Buku: MS ${ch.pageStart} – ${ch.pageEnd} (${ch.pagesCount} MS)</span>
          <span>📑 ${sections.length} Subtajuk Fokus</span>
          <span>⏱ ~${ch.readingMinutes} minit bacaan</span>
          <span>📝 ${ch.wordCount.toLocaleString('ms-MY')} perkataan</span>
        </div>
      `;

      // Summary button visibility
      const btnSum = document.getElementById('btnChapterSummary');
      if (btnSum) {
        btnSum.hidden = !ch.summaryMd;
        btnSum.onclick = () => openDialog(`Ringkasan Ilmiah — ${ch.title}`, `<div class="malay-col">${renderMarkdown(ch.summaryMd)}</div>`);
      }

      renderSubtopicFocusBar(ch);
      renderChapterPages(ch);
      renderChapterPager(ch);

      const pageToSave = targetPage || ch.pageStart;
      writeLS(STORAGE_KEYS.LAST_READ, JSON.stringify({ cid, page: pageToSave }));
      updateResumeUI();

      if (targetPage) {
        setTimeout(() => scrollToPageCard(targetPage), 60);
      }
    } catch (err) {
      container.innerHTML = `<div class="page-card"><div class="page-body">Maaf, gagal memuatkan bab ini. Sila cuba lagi. (${escHtml(err.message)})</div></div>`;
    }
  }

  const CHAPTER_CRESTS = {
    ch00: { openPage: 7,   msBadge: 'MUKADIMAH',     msNum: '✦',  arOrdinal: 'مُقَدِّمَةُ الْكِتَابِ', arNum: '✦',  msShort: 'Mukadimah' },
    ch01: { openPage: 13,  msBadge: 'BAB 01',        msNum: '01', arOrdinal: 'الْبَابُ الْأَوَّلُ',     arNum: '١',  msShort: 'Mengamati Fenomena Tarbiah' },
    ch02: { openPage: 25,  msBadge: 'BAB 02',        msNum: '02', arOrdinal: 'الْبَابُ الثَّانِي',      arNum: '٢',  msShort: 'Prinsip-Prinsip Komprehensif Tarbiah' },
    ch03: { openPage: 53,  msBadge: 'BAB 03',        msNum: '03', arOrdinal: 'الْبَابُ الثَّالِثُ',     arNum: '٣',  msShort: 'Entiti Akhlak' },
    ch04: { openPage: 81,  msBadge: 'BAB 04',        msNum: '04', arOrdinal: 'الْبَابُ الرَّابِعُ',     arNum: '٤',  msShort: 'Pencantuman Semula Serpihan' },
    ch05: { openPage: 119, msBadge: 'BAB 05',        msNum: '05', arOrdinal: 'الْبَابُ الْخَامِسُ',     arNum: '٥',  msShort: 'Prestasi Intelek Ketamadunan' },
    ch06: { openPage: 141, msBadge: 'BAB 06',        msNum: '06', arOrdinal: 'الْبَابُ السَّادِسُ',     arNum: '٦',  msShort: 'Manuver & Keanjalan Tarbiah' },
    ch07: { openPage: 165, msBadge: 'BAB 07',        msNum: '07', arOrdinal: 'الْبَابُ السَّابِعُ',     arNum: '٧',  msShort: 'Bersama Kita Memikul Kesukaran' },
    ch08: { openPage: 187, msBadge: 'BAB 08',        msNum: '08', arOrdinal: 'الْبَابُ الثَّامِنُ',     arNum: '٨',  msShort: 'Metodologi Prestasi Kepeloporan' },
    ch09: { openPage: 197, msBadge: 'BAB 09',        msNum: '09', arOrdinal: 'الْبَابُ التَّاسِعُ',     arNum: '٩',  msShort: 'Penyesuaian dengan Era Pengkhususan' },
    ch10: { openPage: 217, msBadge: 'BAB 10',        msNum: '10', arOrdinal: 'الْبَابُ الْعَاشِرُ',     arNum: '١٠', msShort: 'Tugasan Fizik Dakwah' },
    ch11: { openPage: 297, msBadge: 'BAB 11',        msNum: '11', arOrdinal: 'الْبَابُ الْحَادِيَ عَشَرَ', arNum: '١١', msShort: 'Tarbiah Berpandukan Sugesti Industri' },
    ch12: { openPage: 338, msBadge: 'BAB 12',        msNum: '12', arOrdinal: 'الْبَابُ الثَّانِيَ عَشَرَ', arNum: '١٢', msShort: 'Mencapai Kemuncak' },
    ch13: { openPage: 371, msBadge: 'PENUTUP BUKU', msNum: '۞',  arOrdinal: 'خَاتِمَةُ الْكِتَابِ',   arNum: '۞',  msShort: 'Penutup Buku (Khātimah)' },
  };

  function stripLeadingChapterTitleMs(md, cid) {
    if (!md) return '';
    const lines = md.split(/\r?\n/);
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    if (i < lines.length) {
      const first = lines[i].trim();
      // Strip redundant top chapter title lines like "## BAB 4: ...", "## 7. BERSAMA..."
      if (/^#{1,3}\s+(?:BAB\s+\d+|7\.\s+BERSAMA)/i.test(first)) {
        i++;
        while (i < lines.length && !lines[i].trim()) i++;
        // Also strip immediate transliterated subtitle line like "*(Manhajiyyah...)*" or "### *(Muhimmah...)*"
        if (i < lines.length && /^(?:#{1,4}\s+)?\*\([^)]+\)\*$/.test(lines[i].trim())) {
          i++;
        }
      }
    }
    return lines.slice(i).join('\n').trim();
  }

  function stripLeadingChapterTitleAr(md, cid) {
    if (!md) return '';
    const lines = md.split(/\r?\n/);
    let i = 0;
    const isChapterStub = (raw) => {
      const s = raw.replace(ARABIC_DIACRITICS, '').replace(/[*#_\s:.\-()]+/g, ' ').trim();
      if (!s) return true;
      // Standalone number (1..12)
      if (/^\d{1,2}$/.test(s)) return true;
      // Bab 1 special opener "مع أولى"
      if (cid === 'ch01' && s === 'مع أولى') return true;
      // Standard chapter title lines across ch00..ch13
      const titleStems = [
        'مقدمة', 'الظاهرة التربوية', 'جوامع التربية', 'الكتلة الأخلاقية',
        'تركيب الشظايا', 'الأداء المعرفي الحضاري', 'المناورة التربوية',
        'معا نعاني', 'معاً نعاني', 'منهجية الأداء الريادي',
        'منهجية التجانس مع عصر التخصص', 'مهمة الفيزياء الدعوية',
        'منهج التربية بإيحاءات الصناعة', 'بلوغ الذروة', 'خاتمة',
      ];
      const noNum = s.replace(/^(?:الباب\s+\S+\s+)?(?:\d{1,2}\s+)?/, '').replace(/\s+\d{1,2}$/, '').trim();
      return titleStems.includes(noNum);
    };
    let consumed = 0;
    while (i < lines.length && consumed < 4) {
      const trimmed = lines[i].trim();
      if (!trimmed) { i++; continue; }
      if (isChapterStub(trimmed)) {
        i++;
        consumed++;
      } else {
        break;
      }
    }
    return lines.slice(i).join('\n').trim();
  }

  function renderChapterOpenerCrest(ch, lang, showTasykil) {
    const info = CHAPTER_CRESTS[ch.id];
    if (!info) return '';
    if (lang === 'arab') {
      const ord = showTasykil ? info.arOrdinal : info.arOrdinal.replace(ARABIC_DIACRITICS, '');
      const ttl = showTasykil ? ch.arabicTitle : ch.arabicTitle.replace(ARABIC_DIACRITICS, '');
      const showEyebrow = ch.id !== 'ch00' && ch.id !== 'ch13';
      return `
        <div class="ch-opener-crest is-arabic" dir="rtl">
          <div class="ch-crest-medallion" aria-hidden="true"><span class="ch-crest-num">${escHtml(info.arNum)}</span></div>
          ${showEyebrow ? `<div class="ch-crest-eyebrow">${escHtml(ord)}</div>` : ''}
          <h2 class="ch-crest-title">${escHtml(ttl)}</h2>
          <div class="ch-crest-divider" aria-hidden="true">❖</div>
        </div>
      `;
    }
    return `
      <div class="ch-opener-crest is-malay">
        <div class="ch-crest-medallion" aria-hidden="true"><span class="ch-crest-num">${escHtml(info.msNum)}</span></div>
        <div class="ch-crest-eyebrow">${escHtml(info.msBadge)}</div>
        <h2 class="ch-crest-title">${escHtml(info.msShort)}</h2>
        <div class="ch-crest-divider" aria-hidden="true">❖</div>
      </div>
    `;
  }

  function renderChapterPages(ch) {
    const container = document.getElementById('readerPagesContainer');
    const mode = state.readMode;
    const tasykilBtn = document.getElementById('btnToggleTasykil');
    if (tasykilBtn) tasykilBtn.hidden = mode === 'melayu';

    const bookmarkedSet = new Set(state.bookmarks.map((b) => `${b.cid}:${b.page}`));

    // Limit rendered pages to the active Subtajuk when in Focus Mode (minimizes long vertical scroll!)
    let visiblePages = ch.pages;
    if (state.focusMode === 'subtopic') {
      const sections = getChapterSections(ch);
      const sec = sections[Math.max(0, Math.min(sections.length - 1, state.currentSectionIdx))];
      if (sec) {
        visiblePages = ch.pages.filter((p) => p.page >= sec.pageStart && p.page <= sec.pageEnd);
      }
    }

    container.innerHTML = visiblePages
      .map((p, idx) => {
        // Modern Web Guidance (defer-rendering-heavy-content): strictly apply below the fold (idx >= 2)
        const deferClass = idx >= 2 ? ' page-card-deferred' : '';
        const isMarked = bookmarkedSet.has(`${ch.id}:${p.page}`);

        const crestInfo = CHAPTER_CRESTS[ch.id];
        const isOpenerPage = crestInfo && p.page === crestInfo.openPage;
        const msMdToRender = isOpenerPage ? stripLeadingChapterTitleMs(p.malayMd, ch.id) : p.malayMd;
        const arMdToRender = isOpenerPage ? stripLeadingChapterTitleAr(p.arabicMd, ch.id) : p.arabicMd;
        const msCrestHtml = isOpenerPage ? renderChapterOpenerCrest(ch, 'melayu', state.showTasykil) : '';
        const arCrestHtml = isOpenerPage ? renderChapterOpenerCrest(ch, 'arab', state.showTasykil) : '';

        let bodyContent = '';
        if (mode === 'melayu') {
          bodyContent = `<div class="malay-col">${msCrestHtml}${renderMarkdown(msMdToRender, p.footnotes)}</div>`;
        } else if (mode === 'arab') {
          bodyContent = `<div class="arabic-col" dir="rtl"><div class="arabic-col-label">Matan Arab Asal • MS ${p.page}</div>${arCrestHtml}${renderArabicMd(arMdToRender, state.showTasykil)}</div>`;
        } else {
          bodyContent = `
            <div class="malay-col">${msCrestHtml}${renderMarkdown(msMdToRender, p.footnotes)}</div>
            <div class="arabic-col" dir="rtl"><div class="arabic-col-label">Matan Arab Asal • MS ${p.page}</div>${arCrestHtml}${renderArabicMd(arMdToRender, state.showTasykil)}</div>
          `;
        }

        const fnBoxHtml = p.footnotes && p.footnotes.length && mode !== 'arab'
          ? `<div class="fn-box"><div class="fn-box-title">Nota Kaki Halaman ${p.page}</div>${p.footnotes.map((fn) => `<div class="fn-item"><strong>[${escHtml(fn.ref)}]</strong> ${formatInline(fn.text)}</div>`).join('')}</div>`
          : '';

        return `
          <article class="page-card${deferClass}" id="page-ms-${p.page}" data-page-num="${p.page}">
            <div class="page-card-header">
              <span class="page-badge">📄 Halaman Buku: MS ${p.page}</span>
              <div style="display:flex;gap:6px;">
                ${p.arabicMd ? `<button type="button" class="btn" data-speak-page="${p.page}" style="padding:4px 11px;font-size:0.78rem;" title="Dengar bacaan teks Arab halaman ini">🔊 Arab</button>` : ''}
                <button type="button" class="btn ${isMarked ? 'active' : ''}" data-bm-page="${p.page}" style="padding:4px 11px;font-size:0.78rem;">
                  ${isMarked ? '★ Ditanda' : '☆ Tanda'}
                </button>
              </div>
            </div>
            <div class="page-body ${mode === 'dwibahasa' ? 'bilingual-grid' : ''}">
              ${bodyContent}
            </div>
            ${fnBoxHtml ? `<div style="padding:0 24px 18px;">${fnBoxHtml}</div>` : ''}
          </article>
        `;
      })
      .join('');

    // Wire bookmark buttons
    container.querySelectorAll('[data-bm-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pg = Number(btn.dataset.bmPage);
        toggleBookmark(ch.id, ch.title, pg);
        const nowMarked = state.bookmarks.some((b) => b.cid === ch.id && b.page === pg);
        btn.classList.toggle('active', nowMarked);
        btn.textContent = nowMarked ? '★ Ditanda' : '☆ Tanda';
      });
    });

    // Wire per-page Arabic TTS buttons
    container.querySelectorAll('[data-speak-page]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pg = Number(btn.dataset.speakPage);
        if (state.speakingScope?.type === 'page' && state.speakingScope.id === pg) {
          stopArabicSpeech();
          return;
        }
        const pgObj = ch.pages.find((x) => x.page === pg);
        if (pgObj?.arabicMd) {
          speakArabicTexts([stripArMarkdownForTts(pgObj.arabicMd)], { type: 'page', id: pg });
        }
      });
    });

    // Wire inline footnote modal clicks
    container.querySelectorAll('.fn-ref').forEach((btn) => {
      btn.addEventListener('click', () => {
        const card = btn.closest('.page-card');
        const pgNum = Number(card?.dataset.pageNum);
        const pageObj = ch.pages.find((x) => x.page === pgNum);
        const fn = pageObj?.footnotes?.find((x) => String(x.ref) === btn.dataset.fnRef);
        if (fn) {
          openDialog(`Nota Kaki [${fn.ref}] — MS ${pgNum}`, `<div class="malay-col"><p>${formatInline(fn.text)}</p></div>`);
        }
      });
    });
  }

  function renderChapterPager(ch) {
    const cid = ch.id;
    const chIdx = state.manifest.chapters.findIndex((c) => c.id === cid);
    const prevCh = chIdx > 0 ? state.manifest.chapters[chIdx - 1] : null;
    const nextCh = chIdx < state.manifest.chapters.length - 1 ? state.manifest.chapters[chIdx + 1] : null;
    const pager = document.getElementById('chapterPager');
    if (!pager) return;

    const sections = getChapterSections(ch);
    if (state.focusMode === 'subtopic' && sections.length > 1) {
      const secIdx = Math.max(0, Math.min(sections.length - 1, state.currentSectionIdx));
      const prevSec = secIdx > 0 ? sections[secIdx - 1] : null;
      const nextSec = secIdx < sections.length - 1 ? sections[secIdx + 1] : null;
      const curSec = sections[secIdx];
      const trimTitle = (s) => (s.length > 42 ? s.slice(0, 40) + '…' : s);

      pager.innerHTML = `
        ${prevSec
          ? `<button type="button" class="btn" id="btnPrevSec">← Subtajuk ${secIdx}: ${escHtml(trimTitle(prevSec.title))}</button>`
          : (prevCh ? `<button type="button" class="btn" id="btnPrevCh">← ${escHtml(prevCh.title)}</button>` : '<span></span>')}
        <span class="pager-center-pill">Subtajuk ${secIdx + 1} / ${sections.length} • MS ${curSec.pageStart}–${curSec.pageEnd}</span>
        <button type="button" class="btn btn-home-footer" id="btnPagerHome" title="Kembali ke Paparan Utama (Home)">🏠 Home</button>
        ${nextSec
          ? `<button type="button" class="btn btn-primary" id="btnNextSec">Subtajuk ${secIdx + 2}: ${escHtml(trimTitle(nextSec.title))} →</button>`
          : (nextCh ? `<button type="button" class="btn btn-primary" id="btnNextCh">${escHtml(nextCh.title)} →</button>` : '<span></span>')}
      `;

      document.getElementById('btnPrevSec')?.addEventListener('click', () => selectSubtopicSection(ch, secIdx - 1, true));
      document.getElementById('btnNextSec')?.addEventListener('click', () => selectSubtopicSection(ch, secIdx + 1, true));
      document.getElementById('btnPrevCh')?.addEventListener('click', () => openChapter(prevCh.id));
      document.getElementById('btnNextCh')?.addEventListener('click', () => openChapter(nextCh.id));
      document.getElementById('btnPagerHome')?.addEventListener('click', () => switchView('beranda'));
      renderReaderEndQuiz(ch);
      return;
    }

    pager.innerHTML = `
      ${prevCh ? `<button type="button" class="btn" id="btnPrevCh">← ${escHtml(prevCh.title)}</button>` : '<span></span>'}
      <button type="button" class="btn btn-home-footer" id="btnPagerHome" title="Kembali ke Paparan Utama (Home)">🏠 Home</button>
      ${nextCh ? `<button type="button" class="btn btn-primary" id="btnNextCh">${escHtml(nextCh.title)} →</button>` : '<span></span>'}
    `;
    document.getElementById('btnPrevCh')?.addEventListener('click', () => openChapter(prevCh.id));
    document.getElementById('btnNextCh')?.addEventListener('click', () => openChapter(nextCh.id));
    document.getElementById('btnPagerHome')?.addEventListener('click', () => switchView('beranda'));
    renderReaderEndQuiz(ch);
  }

  function scrollToPageCard(pageNum) {
    const el = document.getElementById(`page-ms-${pageNum}`);
    if (el) {
      const stickyBar = document.querySelector('.nav-tabs') || document.querySelector('.topbar');
      const stickyH = stickyBar ? Math.max(0, stickyBar.getBoundingClientRect().bottom) : 118;
      const topY = el.getBoundingClientRect().top + window.scrollY - stickyH - 12;
      window.scrollTo({ top: Math.max(0, topY), behavior: 'instant' });
      el.style.outline = '2px solid var(--brand-accent)';
      setTimeout(() => { el.style.outline = ''; }, 2000);
      writeLS(STORAGE_KEYS.LAST_READ, JSON.stringify({ cid: state.currentChapterId, page: pageNum }));
      updateResumeUI();
    }
  }

  function jumpToBookPage(pageNum) {
    const num = Number(pageNum);
    if (!num || num < 7 || num > 374) {
      showToast('Sila masukkan nombor halaman antara 7 hingga 374');
      return;
    }
    const chMeta = state.manifest.chapters.find((c) => num >= c.pageStart && num <= c.pageEnd);
    if (!chMeta) {
      showToast(`Halaman ${num} ialah halaman pemisah kosong`);
      return;
    }
    if (chMeta.id === state.currentChapterId && state.currentView === 'pembaca') {
      const ch = state.chapterCache.get(chMeta.id);
      if (ch && state.focusMode === 'subtopic') {
        const targetSecIdx = findSectionIndexForPage(ch, num);
        if (targetSecIdx !== state.currentSectionIdx) {
          selectSubtopicSection(ch, targetSecIdx, false);
        }
      }
      setTimeout(() => scrollToPageCard(num), 30);
    } else {
      openChapter(chMeta.id, num);
    }
  }

  // --- Bookmarks ---
  function loadBookmarks() {
    try {
      state.bookmarks = JSON.parse(readLS(STORAGE_KEYS.BOOKMARKS, '[]')) || [];
    } catch {
      state.bookmarks = [];
    }
  }

  function toggleBookmark(cid, chapterTitle, page) {
    const idx = state.bookmarks.findIndex((b) => b.cid === cid && b.page === page);
    if (idx >= 0) {
      state.bookmarks.splice(idx, 1);
      showToast(`Penanda MS ${page} dibuang`);
    } else {
      state.bookmarks.unshift({ cid, chapterTitle, page, savedAt: Date.now() });
      showToast(`Halaman MS ${page} ditanda (★)`);
    }
    writeLS(STORAGE_KEYS.BOOKMARKS, JSON.stringify(state.bookmarks));
    updateResumeUI();
  }

  function renderBookmarksView() {
    const wrap = document.getElementById('bookmarksList');
    if (!state.bookmarks.length) {
      wrap.innerHTML = `<div class="spotlight-card"><p style="margin:0;color:var(--text-muted);">Belum ada halaman yang ditanda. Tekan butang <strong>☆ Tanda</strong> pada mana-mana halaman di dalam Pembaca Buku untuk menyimpannya di sini.</p></div>`;
      return;
    }
    wrap.innerHTML = state.bookmarks
      .map((b) => `
        <div class="search-result-card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
          <div data-open-bm="${b.cid}:${b.page}" style="flex:1;">
            <strong style="color:var(--brand-primary);">★ MS ${b.page}</strong> — ${escHtml(b.chapterTitle)}
          </div>
          <button type="button" class="btn" data-del-bm="${b.cid}:${b.page}" style="padding:4px 10px;font-size:0.78rem;">Buang</button>
        </div>
      `)
      .join('');
    wrap.querySelectorAll('[data-open-bm]').forEach((el) => {
      el.addEventListener('click', () => {
        const [cid, p] = el.dataset.openBm.split(':');
        openChapter(cid, Number(p));
      });
    });
    wrap.querySelectorAll('[data-del-bm]').forEach((el) => {
      el.addEventListener('click', () => {
        const [cid, p] = el.dataset.delBm.split(':');
        toggleBookmark(cid, '', Number(p));
        renderBookmarksView();
      });
    });
  }

  // --- Footnotes Master Index ---
  function renderFootnotesIndex(query) {
    const q = normalizeSearchText(query);
    const filtered = q
      ? state.footnotes.filter((f) => normalizeSearchText(`${f.text} ${f.chapterTitle} ${f.page}`).includes(q))
      : state.footnotes;

    const lbl = document.getElementById('footnotesCountLabel');
    if (lbl) lbl.textContent = `${filtered.length} daripada ${state.footnotes.length} nota kaki`;

    const list = document.getElementById('footnotesIndexList');
    if (!filtered.length) {
      list.innerHTML = `<p style="color:var(--text-muted);">Tiada nota kaki sepadan dengan carian.</p>`;
      return;
    }
    list.innerHTML = filtered
      .map((f) => `
        <div class="search-result-card" data-fn-jump="${f.chapterId}:${f.page}">
          <div style="font-size:0.8rem;color:var(--brand-accent);font-weight:700;margin-bottom:4px;">
            [${escHtml(f.ref)}] ${escHtml(f.chapterTitle)} • MS ${f.page}
          </div>
          <div style="font-size:0.9rem;color:var(--text-body);">${formatInline(f.text)}</div>
        </div>
      `)
      .join('');

    list.querySelectorAll('[data-fn-jump]').forEach((el) => {
      el.addEventListener('click', () => {
        const [cid, p] = el.dataset.fnJump.split(':');
        openChapter(cid, Number(p));
      });
    });
  }

  // --- Quotes View ---
  function renderQuotesView() {
    const themes = ['Semua', ...new Set(state.quotes.map((q) => q.theme))];
    const chipsEl = document.getElementById('quoteThemeChips');
    chipsEl.innerHTML = themes
      .map((t) => `<button type="button" class="chip ${t === state.activeQuoteTheme ? 'active' : ''}" data-qtheme="${escHtml(t)}">${escHtml(t)}</button>`)
      .join('');
    chipsEl.querySelectorAll('[data-qtheme]').forEach((b) => {
      b.addEventListener('click', () => {
        state.activeQuoteTheme = b.dataset.qtheme;
        renderQuotesView();
      });
    });

    const qStr = normalizeSearchText(document.getElementById('quoteSearchInput')?.value || '');
    const items = state.quotes.filter((q) => {
      const okTheme = state.activeQuoteTheme === 'Semua' || q.theme === state.activeQuoteTheme;
      const okText = !qStr || normalizeSearchText(`${q.quote} ${q.arabic || ''} ${q.theme} ${q.chapter}`).includes(qStr);
      return okTheme && okText;
    });

    const cnt = document.getElementById('quotesCountLabel');
    if (cnt) cnt.textContent = `${items.length} mutiara hikmah`;

    const grid = document.getElementById('quotesGrid');
    grid.innerHTML = items
      .map((q) => `
        <article class="quote-card" data-quote-id="${q.id}" data-has-ar="${q.arabic ? '1' : '0'}">
          <span class="quote-theme">${escHtml(q.theme)}</span>
          ${q.arabic ? `<div class="quote-ar" dir="rtl">${escHtml(q.arabic).replace(/(﴿[^﴾]+﴾)/g, '<span class="quran-verse">$1</span>')}</div>` : ''}
          <p class="quote-ms">“${escHtml(q.quote)}”</p>
          <div class="quote-foot">
            <span>#${q.id} • ${escHtml(q.chapter)} • MS ${q.page}</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${q.arabic ? `<button type="button" class="btn" data-speak-q="${q.id}" style="padding:4px 10px;font-size:0.76rem;">🔊 Dengar</button>` : ''}
              <button type="button" class="btn" data-copy-q="${q.id}" style="padding:4px 10px;font-size:0.76rem;">Salin</button>
              <button type="button" class="btn btn-primary" data-jump-q="${q.cid}:${q.page}" style="padding:4px 10px;font-size:0.76rem;">MS ${q.page}</button>
            </div>
          </div>
        </article>
      `)
      .join('');

    grid.querySelectorAll('[data-speak-q]').forEach((b) => {
      b.addEventListener('click', () => {
        const qid = Number(b.dataset.speakQ);
        if (state.speakingScope?.type === 'quote' && state.speakingScope.id === qid) {
          stopArabicSpeech();
          return;
        }
        quotePlaylist.active = false;
        const qObj = state.quotes.find((x) => x.id === qid);
        if (qObj?.arabic) speakArabicTexts([qObj.arabic], { type: 'quote', id: qid });
      });
    });
    syncSpeakButtons();

    grid.querySelectorAll('[data-copy-q]').forEach((b) => {
      b.addEventListener('click', () => {
        const qObj = state.quotes.find((x) => x.id === Number(b.dataset.copyQ));
        if (!qObj) return;
        const shareTxt = `${qObj.arabic ? qObj.arabic + '\n\n' : ''}“${qObj.quote}”\n— Asy-Syeikh Muhammad Ahmad al-Rasyid (Manhajiyyah al-Tarbiyyah al-Da‘wiyyah, ${qObj.chapter}, MS ${qObj.page})`;
        navigator.clipboard?.writeText(shareTxt).then(() => showToast('Mutiara hikmah disalin!')).catch(() => showToast('Gagal menyalin'));
      });
    });

    grid.querySelectorAll('[data-jump-q]').forEach((b) => {
      b.addEventListener('click', () => {
        const [cid, p] = b.dataset.jumpQ.split(':');
        openChapter(cid, Number(p));
      });
    });
  }

  // --- Ringkasan 14 Bahagian & 12 Infografik Aliran ---
  function renderInfografikView() {
    if (!state.infografikData) return;
    const { infographics, chaptersSummary } = state.infografikData;
    const q = (document.getElementById('infoSearchInput')?.value || '').trim().toLowerCase();

    // Toggle panels
    document.getElementById('infoModulesPanel').hidden = state.activeInfoSubtab !== 'modules';
    document.getElementById('infoRingkasanPanel').hidden = state.activeInfoSubtab !== 'ringkasan';

    // Category chips
    const cats = [
      { id: 'all', label: `Semua Modul (${infographics.length})` },
      { id: 'asas', label: 'Mukadimah & Peta' },
      { id: 'akhlak', label: 'Bab 3: 10 Akhlak' },
      { id: 'integrasi', label: 'Bab 4: ‘Usyāriyyāt' },
      { id: 'intelek', label: 'Bab 5: 5 Intelek' },
      { id: 'fizik', label: 'Bab 10: 10 Hukum & 8 Kreativiti' },
      { id: 'industri', label: 'Bab 11: Industri' },
      { id: 'kemuncak', label: 'Bab 12: 4 Babak & Segi Tiga' },
      { id: 'penutup', label: 'Penutup: 3 Lingkaran' },
    ];
    const chipsEl = document.getElementById('infoCatChips');
    chipsEl.innerHTML = cats
      .map((c) => `<button type="button" class="chip ${c.id === state.activeInfoCat ? 'active' : ''}" data-icat="${c.id}">${escHtml(c.label)}</button>`)
      .join('');
    chipsEl.querySelectorAll('[data-icat]').forEach((b) => {
      b.addEventListener('click', () => {
        state.activeInfoCat = b.dataset.icat;
        renderInfografikView();
      });
    });

    // Render 12 Infographic Modules
    const filteredMods = infographics.filter((m) => {
      const okCat = state.activeInfoCat === 'all' || m.cat === state.activeInfoCat;
      const hay = `${m.title} ${m.intro} ${m.ref} ${m.items.map((x) => x.title + ' ' + x.desc).join(' ')}`.toLowerCase();
      return okCat && (!q || hay.includes(q));
    });

    const modsWrap = document.getElementById('infoModulesList');
    modsWrap.innerHTML = filteredMods.length
      ? filteredMods.map((mod) => `
          <section class="info-module">
            <div class="info-mod-head">
              <div style="display:flex;align-items:center;gap:12px;">
                <span class="info-num">${escHtml(mod.num)}</span>
                <div>
                  <h2>${escHtml(mod.title)}</h2>
                  <div class="info-ar" dir="rtl">${escHtml(mod.arabic)}</div>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="info-ref">${escHtml(mod.ref)}</span>
                <button type="button" class="btn btn-primary" data-info-jump="${mod.cid}:${mod.page}" style="padding:4px 11px;font-size:0.78rem;">Buka MS ${mod.page}</button>
              </div>
            </div>
            <p class="info-intro">${escHtml(mod.intro)}</p>
            <div class="info-grid ${escHtml(mod.layout)}">
              ${mod.items.map((it) => `
                <div class="info-item">
                  <div class="info-item-tag">${escHtml(it.tag)}</div>
                  <div class="info-item-title">${escHtml(it.title)}</div>
                  <p class="info-item-desc">${escHtml(it.desc)}</p>
                </div>
              `).join('')}
            </div>
            ${mod.callout ? `<div class="info-callout"><strong>💡 Rumusan Strategik:</strong> ${escHtml(mod.callout)}</div>` : ''}
          </section>
        `).join('')
      : '<p style="color:var(--text-muted);">Tiada modul infografik sepadan dengan carian.</p>';

    modsWrap.querySelectorAll('[data-info-jump]').forEach((b) => {
      b.addEventListener('click', () => {
        const [cid, p] = b.dataset.infoJump.split(':');
        openChapter(cid, Number(p));
      });
    });

    // Render Ringkasan 14 Bahagian & Subtajuk
    const filteredSum = chaptersSummary.filter((ch) => {
      if (!q) return true;
      const hay = `${ch.title} ${ch.arabicTitle} ${ch.coreThesis} ${ch.keyPoints.join(' ')} ${ch.subtopics.map((s) => s.title).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    const ringWrap = document.getElementById('ringkasanList');
    ringWrap.innerHTML = filteredSum.length
      ? filteredSum.map((ch) => `
          <article class="ringkasan-card">
            <div class="info-mod-head">
              <div>
                <span class="ch-num" style="margin-bottom:6px;">${ch.number === '00' ? 'MUKADIMAH' : ch.number === '13' ? 'PENUTUP' : 'BAB ' + Number(ch.number)} • MS ${ch.pageStart} – ${ch.pageEnd}</span>
                <h2 style="margin:4px 0 2px;">${escHtml(ch.title)}</h2>
                <div class="info-ar" dir="rtl">${escHtml(ch.arabicTitle)}</div>
              </div>
              <button type="button" class="btn btn-primary" data-ring-open="${ch.id}:${ch.pageStart}">Baca Bab Ini →</button>
            </div>
            <p style="margin:8px 0 10px;color:var(--text-body);font-size:0.94rem;"><strong>Tesis Teras:</strong> ${escHtml(ch.coreThesis)}</p>
            ${ch.keyPoints.length ? `<ul style="margin:0 0 10px;padding-left:1.25em;font-size:0.88rem;color:var(--text-body);">${ch.keyPoints.map((kp) => `<li style="margin-bottom:4px;">${escHtml(kp)}</li>`).join('')}</ul>` : ''}
            ${ch.subtopics.length ? `
              <div style="font-family:'Outfit',sans-serif;font-size:0.78rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-top:10px;">Subtajuk Utama (${ch.subtopics.length}) — Klik untuk lompat terus:</div>
              <div class="ringkasan-sub-list">
                ${ch.subtopics.map((st) => `<button type="button" class="subtopic-pill-btn" data-ring-open="${ch.id}:${st.page}"><span>${escHtml(st.title)}</span><strong style="color:var(--brand-accent);">MS ${st.page}</strong></button>`).join('')}
              </div>
            ` : ''}
          </article>
        `).join('')
      : '<p style="color:var(--text-muted);">Tiada ringkasan bab sepadan dengan carian.</p>';

    ringWrap.querySelectorAll('[data-ring-open]').forEach((b) => {
      b.addEventListener('click', () => {
        const [cid, p] = b.dataset.ringOpen.split(':');
        openChapter(cid, Number(p));
      });
    });
  }

  // --- Modul Khas: Sumbangan kepada Ummah Fadhilah, Kuasa Nasional & PBI ---
  function renderGagasanPbiView() {
    const d = state.gagasanPbi;
    const root = document.getElementById('pbiContentRoot');
    if (!d || !root) return;

    root.innerHTML = `
      <div class="chapter-header-card" style="margin-bottom:20px;">
        <div class="ch-ar-lg" dir="rtl">${escHtml(d.arabicTitle)}</div>
        <h1>${escHtml(d.title)}</h1>
        <p style="margin:4px 0 0;color:#dbeafe;font-size:0.95rem;">${escHtml(d.subtitle)}</p>
      </div>

      <div class="pbi-stage" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <div class="pbi-stage-tag" style="margin-bottom:4px;">📕 Dokumen Rujukan Am Peradaban</div>
          <div style="font-weight:700;color:var(--text-main);font-size:0.96rem;">Gagasan Ummah Fadhilah, Kuasa Nasional &amp; Peradaban Baru Islam (PBI)</div>
          <div style="font-size:0.84rem;color:var(--text-muted);margin-top:2px;">Dokumen pengenalan am kerangka tasawur strategik &amp; wawasan 100 tahun kedua (PDF, 425 KB).</div>
        </div>
        <a href="./Gagasan_Ummah_Fadhilah_Kuasa_Nasional_dan_PBI.pdf" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:10px;background:var(--brand-deep);color:#ffffff;font-weight:700;font-size:0.88rem;text-decoration:none;border:1px solid var(--border-strong);flex-shrink:0;">📕 Buka Dokumen Am (.pdf)</a>
      </div>

      <!-- TAHAP 1: TETRALOGI -->
      <section class="pbi-stage">
        <div class="pbi-stage-tag">🌱 Tahap 1: Tetralogi Asas Siri Iḥyā’ Fiqh al-Da‘wah (Pembinaan Dalaman Saf)</div>
        <div class="info-grid grid-4">
          ${d.position.tetralogi.map((t) => `
            <div class="info-item">
              <div class="info-ar" dir="rtl" style="font-size:1.25rem;margin-bottom:2px;">${escHtml(t.ar)}</div>
              <div class="info-item-title">${escHtml(t.name)}</div>
              <div class="info-item-tag">${escHtml(t.role)}</div>
              <p class="info-item-desc">${escHtml(t.desc)}</p>
            </div>
          `).join('')}
        </div>
      </section>

      <div class="pbi-bridge-arrow">▼ Menyalurkan Fikrah, Rohani &amp; Strategi ke Kilang Pembinaan Kader Peradaban ▼</div>

      <!-- TAHAP 2: MANHAJIYYAH -->
      <section class="pbi-hero-bridge">
        <div class="hero-badge">👑 Tahap 2: Buku Ketujuh — Enjin Kejuruteraan Insan Peradaban</div>
        <div class="hero-arabic" dir="rtl" style="font-size:1.65rem;">${escHtml(d.position.bridge.ar)}</div>
        <h2 style="font-family:'Outfit',sans-serif;margin:4px 0 6px;font-size:1.35rem;">${escHtml(d.position.bridge.name)} — ${escHtml(d.position.bridge.role)}</h2>
        <p style="margin:0;color:#d6e2f5;font-size:0.94rem;line-height:1.68;">${escHtml(d.position.bridge.desc)}</p>
      </section>

      <div class="pbi-bridge-arrow">▼ Melahirkan Tiga Puncak Strategik Gerakan Islam Kontemporari ▼</div>

      <!-- TAHAP 3: 3 PUNCAK (UF, KN, PBI) -->
      <div class="pbi-pillars-grid">
        ${d.pillars.map((pl) => `
          <article class="pbi-pillar-card code-${escHtml(pl.code)}">
            <div class="info-ar" dir="rtl" style="font-size:1.3rem;">${escHtml(pl.ar)}</div>
            <h2 style="font-family:'Outfit',sans-serif;font-size:1.18rem;margin:2px 0 4px;">${escHtml(pl.title)}</h2>
            <div style="font-size:0.8rem;font-weight:700;color:var(--brand-accent);margin-bottom:14px;">${escHtml(pl.badge)}</div>
            ${pl.points.map((pt) => `
              <div class="pbi-point-item">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:4px;">
                  <strong style="font-size:0.88rem;color:var(--brand-primary);">${escHtml(pt.head)}</strong>
                  <button type="button" class="btn btn-primary" data-pbi-jump="${pt.cid}:${pt.page}" style="padding:2px 9px;font-size:0.72rem;flex-shrink:0;">MS ${pt.page}</button>
                </div>
                <p style="margin:0;font-size:0.84rem;color:var(--text-body);line-height:1.55;">${escHtml(pt.desc)}</p>
              </div>
            `).join('')}
          </article>
        `).join('')}
      </div>

      <!-- MATRIKS PEMETAAN BAB 1-12 -->
      <section class="pbi-stage">
        <div class="pbi-stage-tag">🗺️ Matriks Pemetaan Lengkap Bab 1–12 kepada UF, Kuasa Nasional &amp; PBI (Klik baris untuk membaca)</div>
        <div style="overflow-x:auto;">
          <table class="pbi-matrix-table">
            <thead>
              <tr>
                <th>Bahagian Buku</th>
                <th>Teras Doktrin Tarbawi</th>
                <th>Sasaran</th>
                <th>Impak Strategik</th>
              </tr>
            </thead>
            <tbody>
              ${d.matrix.map((row) => `
                <tr data-pbi-jump="${row.cid}:${row.page}">
                  <td><strong>${escHtml(row.part)}</strong></td>
                  <td>${escHtml(row.doctrine)}</td>
                  <td><span class="ch-num">${escHtml(row.target)}</span></td>
                  <td>${escHtml(row.impact)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;

    root.querySelectorAll('[data-pbi-jump]').forEach((el) => {
      el.addEventListener('click', () => {
        const [cid, p] = el.dataset.pbiJump.split(':');
        openChapter(cid, Number(p));
      });
    });
  }

  // --- Full-Book Offline Search ---
  async function loadSearchIndex() {
    if (state.searchIndex) return state.searchIndex;
    const res = await fetch('./data/search_index.json');
    state.searchIndex = await res.json();
    return state.searchIndex;
  }

  async function runGlobalSearch() {
    const input = document.getElementById('globalSearchInput');
    const status = document.getElementById('searchStatus');
    const list = document.getElementById('searchResultsList');
    const rawQ = (input?.value || '').trim();
    if (rawQ.length < 2) {
      status.textContent = 'Sila taip sekurang-kurangnya 2 aksara untuk mencari.';
      list.innerHTML = '';
      return;
    }

    status.textContent = 'Mencari merentasi 368 halaman (Melayu & Arab)...';
    const idx = await loadSearchIndex();
    const qLower = rawQ.toLowerCase();
    const qNorm = normalizeSearchText(rawQ);
    const matches = [];

    for (const item of idx) {
      const posMs = item.txt.toLowerCase().indexOf(qLower);
      const arRaw = item.ar || '';
      const normArHit = arRaw && qNorm.length >= 2 && normalizeSearchText(arRaw).includes(qNorm);
      if (posMs !== -1 || normArHit || item.ch.toLowerCase().includes(qLower) || String(item.p) === rawQ) {
        let snippet;
        if (posMs !== -1) {
          const start = Math.max(0, posMs - 90);
          const end = Math.min(item.txt.length, posMs + 170);
          const rawSnip = (start > 0 ? '…' : '') + item.txt.slice(start, end) + (end < item.txt.length ? '…' : '');
          const safeRe = new RegExp(`(${rawQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
          snippet = escHtml(rawSnip).replace(safeRe, '<mark>$1</mark>');
        } else if (normArHit) {
          const cleanAr = arRaw.replace(ARABIC_DIACRITICS, '');
          const aPos = normalizeSearchText(cleanAr).indexOf(qNorm);
          const aStart = Math.max(0, aPos - 60);
          snippet = `<span dir="rtl" style="display:block;font-family:'Amiri',serif;font-size:1.12rem;">…${escHtml(cleanAr.slice(aStart, aStart + 180))}…</span>`;
        } else {
          snippet = escHtml(item.txt.slice(0, 160) + '…');
        }
        matches.push({ item, snippet });
      }
    }

    status.textContent = `Ditemui ${matches.length} halaman sepadan bagi "${rawQ}"${matches.length > 60 ? ' (memaparkan 60 teratas)' : ''}.`;
    list.innerHTML = matches
      .slice(0, 60)
      .map(({ item, snippet }) => `
        <div class="search-result-card" data-s-jump="${item.cid}:${item.p}">
          <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:5px;font-size:0.82rem;">
            <strong style="color:var(--brand-primary);">${escHtml(item.ch)}</strong>
            <span style="color:var(--brand-accent);font-weight:700;">MS ${item.p}</span>
          </div>
          ${item.sub ? `<div style="font-size:0.84rem;font-weight:600;margin-bottom:4px;">${escHtml(item.sub)}</div>` : ''}
          <div style="font-size:0.88rem;color:var(--text-body);line-height:1.6;">${snippet}</div>
        </div>
      `)
      .join('');

    list.querySelectorAll('[data-s-jump]').forEach((el) => {
      el.addEventListener('click', () => {
        const [cid, p] = el.dataset.sJump.split(':');
        openChapter(cid, Number(p));
      });
    });
  }

  // --- Font Scale ---
  function applyFontScale(scale) {
    state.fontScale = Math.min(1.45, Math.max(0.85, Number(scale) || 1.0));
    document.documentElement.style.setProperty('--reader-font-size', `${(1.08 * state.fontScale).toFixed(2)}rem`);
    document.documentElement.style.setProperty('--arabic-font-size', `${(1.48 * state.fontScale).toFixed(2)}rem`);
    writeLS(STORAGE_KEYS.FONT_SCALE, String(state.fontScale));
  }

  // --- PWA Install & Service Worker ---
  function initPwa() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    const installBtn = document.getElementById('btnInstallPwa');
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (installBtn) installBtn.hidden = false;
    });

    installBtn?.addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      installBtn.hidden = true;
    });
  }

  // --- Wire UI Events ---
  function bindEvents() {
    document.getElementById('brandHomeLink')?.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('beranda');
    });
    document.querySelectorAll('.js-home-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        switchView('beranda');
      });
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.view;
        if (v === 'pembaca' && !state.chapterCache.has(state.currentChapterId)) {
          openChapter(state.currentChapterId);
        } else {
          switchView(v);
        }
      });
    });

    document.getElementById('btnStartReading')?.addEventListener('click', () => openChapter('ch00'));
    document.getElementById('btnOpenSearchHero')?.addEventListener('click', () => {
      switchView('carian');
      document.getElementById('globalSearchInput')?.focus();
    });
    document.getElementById('btnQuickJumpLast')?.addEventListener('click', () => openChapter('ch13', 371));
    document.getElementById('btnQuickBookmarks')?.addEventListener('click', () => switchView('penanda'));

    function openCoverPhilosophyDialog() {
      openDialog(
        '🎨 Falsafah Kulit & Epigraf Buku',
        `
          <div class="phil-covers-row">
            <div class="phil-cover-card">
              <img src="./images/cover_manhajiah.jpg" alt="Kulit Hadapan Buku">
              <div class="phil-cover-cap">Kulit Hadapan — Lukisan Simbolik Pendakwah</div>
            </div>
            <div class="phil-cover-card">
              <img src="./images/kulit_belakang_manhajiah.jpg" alt="Kulit Belakang Buku">
              <div class="phil-cover-cap">Kulit Belakang — Epigraf &amp; Lambang Mihrab</div>
            </div>
          </div>

          <div class="phil-epigraph-box">
            <div class="phil-epigraph-ar" dir="rtl">«سَيْفٌ ... وَمِحْرَابٌ ... وَدَمْعَةُ عَابِدٍ»</div>
            <p class="phil-epigraph-ms">“Sebilah pedang ... sebuah mihrab ... dan titisan air mata seorang hamba yang beribadah.”</p>
            <div class="phil-triad">
              <div class="phil-triad-item">
                <div class="phil-triad-ar" dir="rtl">سَيْفٌ</div>
                <strong>Ketegasan Prinsip:</strong> Keberanian di medan perjuangan dan kekuatan membela kebenaran (<em>fursān bil-nahār</em>).
              </div>
              <div class="phil-triad-item">
                <div class="phil-triad-ar" dir="rtl">مِحْرَابٌ</div>
                <strong>Pusat Tarbiah Rohani:</strong> Solat, munajat, dan ikatan teguh perjuangan dakwah dengan langit.
              </div>
              <div class="phil-triad-item">
                <div class="phil-triad-ar" dir="rtl">دَمْعَةُ عَابِدٍ</div>
                <strong>Kelembutan Hati:</strong> Keikhlasan (<em>tajarrud</em>), rasa gerun kepada Allah, dan rahmat kepada umat (<em>ruhbān bil-layl</em>).
              </div>
            </div>
          </div>

          <h3 style="margin:0 0 8px;font-family:'Outfit',sans-serif;font-size:1rem;color:var(--brand-primary);">Tafsiran Rasmi Kulit Hadapan oleh Pengarang (MS 11)</h3>
          <blockquote style="margin:0 0 12px;padding:10px 14px;border-left:3.5px solid var(--brand-accent);background:var(--bg-surface-alt);border-radius:0 10px 10px 0;font-size:0.88rem;line-height:1.65;">
            <em>“Pada lukisan kulit buku terdapat lambang seorang pendakwah yang sarat diwarnai oleh butiran tarbiah, keluhuran akhlak, dan keluasan ilmu; dia tetap berdiri tegak dengan megah sekalipun dikepung pelbagai rintangan, merenung penuh harapan di tengah kepekatan zaman kegelapan, tatkala jalan perjuangan telah terserlah terang benderang di hadapannya.”</em>
          </blockquote>

          <div class="phil-symbol-list">
            <div class="phil-symbol-row">
              <span class="phil-swatch" style="background:linear-gradient(135deg,#2563eb,#10b981);"></span>
              <div><strong>Susuk Abstrak Berwarna-warni (Kanan Atas):</strong> Lambang <em>pendakwah</em> yang dibentuk oleh kepelbagaian tarbiah, keluhuran akhlak, seni, dan ilmu — berdiri tegak dengan megah.</div>
            </div>
            <div class="phil-symbol-row">
              <span class="phil-swatch" style="background:#855f32;"></span>
              <div><strong>Jeriji Coklat Bersilang (Bawah Kiri):</strong> Lambang <em>kepungan rintangan, ujian, dan sekatan</em> medan dakwah — namun si pendakwah berada tinggi mengatasi jeriji itu.</div>
            </div>
            <div class="phil-symbol-row">
              <span class="phil-swatch" style="background:#111827;"></span>
              <div><strong>Latar Hitam Pekat (Sekeliling):</strong> Lambang <em>kepekatan zaman kegelapan</em>, kezaliman, dan kemelut umat.</div>
            </div>
            <div class="phil-symbol-row">
              <span class="phil-swatch" style="background:#f97316;"></span>
              <div><strong>Petak Jingga Bercahaya (Kiri Atas):</strong> Lambang <em>jendela harapan dan ufuk fajar kebangkitan</em> yang ditenung penuh keyakinan oleh pendakwah.</div>
            </div>
            <div class="phil-symbol-row">
              <span class="phil-swatch" style="background:#2563eb;"></span>
              <div><strong>Jalur Biru Cerah Melintang:</strong> Lambang <em>jalan perjuangan dan manhaj tarbiah yang terang benderang</em> merentas kegelapan zaman.</div>
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button type="button" class="btn btn-primary" id="btnJumpPhilMs11">📖 Baca Catatan Asal di MS 11</button>
          </div>
        `
      );
      document.getElementById('btnJumpPhilMs11')?.addEventListener('click', () => {
        document.getElementById('appDialog')?.close();
        openChapter('ch00', 11);
      });
    }

    document.getElementById('btnCoverPhilosophy')?.addEventListener('click', openCoverPhilosophyDialog);
    document.getElementById('btnCoverPhilosophyImg')?.addEventListener('click', openCoverPhilosophyDialog);

    document.getElementById('headerMenuBtn')?.addEventListener('click', () => {
      const btn = document.getElementById('headerMenuBtn');
      const sb = document.getElementById('readerSidebar');
      if (sb?.classList.contains('mobile-open')) closeMobileSidebar(true);
      else openMobileSidebar(btn);
    });
    document.getElementById('btnToggleSidebar')?.addEventListener('click', () => {
      const btn = document.getElementById('btnToggleSidebar');
      const sb = document.getElementById('readerSidebar');
      if (sb?.classList.contains('mobile-open')) closeMobileSidebar(true);
      else openMobileSidebar(btn);
    });
    document.getElementById('closeSidebarBtn')?.addEventListener('click', () => closeMobileSidebar(true));
    document.getElementById('sidebarBackdrop')?.addEventListener('click', () => closeMobileSidebar(true));
    document.querySelectorAll('.drawer-tab-btn[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const v = btn.dataset.view;
        closeMobileSidebar(false);
        if (v === 'pembaca' && state.currentChapterId) openChapter(state.currentChapterId);
        else switchView(v);
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.getElementById('readerSidebar')?.classList.contains('mobile-open')) {
        closeMobileSidebar(true);
      }
    });
    if (mobileMq.addEventListener) mobileMq.addEventListener('change', syncSidebarMount);
    else if (mobileMq.addListener) mobileMq.addListener(syncSidebarMount);
    setupDrawerSwipeGesture();

    // Sidebar tabs: Subtajuk Bab Ini (top default) vs 14 Bab
    document.querySelectorAll('.sidebar-tab-btn[data-side-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchSidebarTab(btn.dataset.sideTab));
    });

    // Reader language mode switch (scoped strictly to [data-mode])
    document.querySelectorAll('.mode-btn[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.readMode = btn.dataset.mode;
        writeLS(STORAGE_KEYS.READ_MODE, state.readMode);
        document.querySelectorAll('.mode-btn[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.readMode));
        const ch = state.chapterCache.get(state.currentChapterId);
        if (ch) renderChapterPages(ch);
      });
    });

    // Infografik / Ringkasan sub-tab switch
    document.querySelectorAll('.mode-btn[data-infotab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.activeInfoSubtab = btn.dataset.infotab;
        document.querySelectorAll('.mode-btn[data-infotab]').forEach((b) => b.classList.toggle('active', b.dataset.infotab === state.activeInfoSubtab));
        renderInfografikView();
      });
    });

    document.getElementById('infoSearchInput')?.addEventListener('input', () => renderInfografikView());

    // Tasykil toggle
    document.getElementById('btnToggleTasykil')?.addEventListener('click', (e) => {
      state.showTasykil = !state.showTasykil;
      writeLS(STORAGE_KEYS.TASYKIL, state.showTasykil ? '1' : '0');
      e.currentTarget.classList.toggle('active', state.showTasykil);
      e.currentTarget.textContent = state.showTasykil ? 'Baris: HIDUP' : 'Baris: SEMBUNYI';
      const ch = state.chapterCache.get(state.currentChapterId);
      if (ch) renderChapterPages(ch);
    });

    // Subtopic Arabic TTS & Print button
    document.getElementById('btnSpeakSubtopic')?.addEventListener('click', () => {
      if (state.speakingScope?.type === 'subtopic') {
        stopArabicSpeech();
        return;
      }
      const ch = state.chapterCache.get(state.currentChapterId);
      if (!ch) return;
      const sections = getChapterSections(ch);
      let pages = ch.pages;
      if (state.focusMode === 'subtopic') {
        const sec = sections[Math.max(0, Math.min(sections.length - 1, state.currentSectionIdx))];
        if (sec) pages = ch.pages.filter((p) => p.page >= sec.pageStart && p.page <= sec.pageEnd);
      }
      const arTexts = pages.map((p) => stripArMarkdownForTts(p.arabicMd || '')).filter(Boolean);
      speakArabicTexts(arTexts, { type: 'subtopic', id: state.currentSectionIdx });
    });

    document.getElementById('btnPrintReader')?.addEventListener('click', () => window.print());

    // Keyboard navigation in Reader view
    document.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || state.currentView !== 'pembaca') return;
      const tag = document.activeElement?.tagName || '';
      if (['INPUT', 'TEXTAREA', 'SELECT', 'OPTION'].includes(tag)) return;
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'ArrowLeft') document.getElementById('btnPrevSec')?.click() || document.getElementById('btnPrevCh')?.click();
      else if (e.key === 'ArrowRight') document.getElementById('btnNextSec')?.click() || document.getElementById('btnNextCh')?.click();
    });

    if ('speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', renderVoiceBar);
    }

    document.getElementById('btnFontMinus')?.addEventListener('click', () => applyFontScale(state.fontScale - 0.1));
    document.getElementById('btnFontPlus')?.addEventListener('click', () => applyFontScale(state.fontScale + 0.1));

    document.getElementById('jumpPageForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = document.getElementById('jumpPageInput')?.value;
      jumpToBookPage(val);
    });

    document.getElementById('quoteSearchInput')?.addEventListener('input', () => renderQuotesView());
    document.getElementById('footnoteSearchInput')?.addEventListener('input', (e) => renderFootnotesIndex(e.target.value));

    document.getElementById('btnRunSearch')?.addEventListener('click', runGlobalSearch);
    document.getElementById('globalSearchInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') runGlobalSearch();
    });

    document.getElementById('btnClearBookmarks')?.addEventListener('click', () => {
      if (!state.bookmarks.length) return;
      state.bookmarks = [];
      writeLS(STORAGE_KEYS.BOOKMARKS, '[]');
      renderBookmarksView();
      updateResumeUI();
      showToast('Semua penanda halaman telah dikosongkan');
    });

    document.getElementById('btnInfoDialog')?.addEventListener('click', () => {
      openDialog(
        'Maklumat Naskhah Digital',
        `
          <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;margin-bottom:14px;">
            <img src="./images/cover_manhajiah.jpg" alt="Kulit Buku" style="width:110px;border-radius:8px;border:1px solid var(--border-strong);">
            <div style="flex:1;min-width:200px;">
              <p style="margin:0 0 6px;"><strong>Manhajiyyah al-Tarbiyyah al-Da‘wiyyah</strong><br><em>(Metodologi Pendidikan Dakwah)</em></p>
              <p style="margin:0 0 6px;font-size:0.9rem;color:var(--text-muted);">Karya: Asy-Syeikh Muhammad Ahmad al-Rasyid <em>rahimahullah</em><br>Siri: <em>Iḥyā’ Fiqh al-Da‘wah</em> — Buku Ketujuh</p>
              <p style="margin:0 0 8px;font-family:'Amiri',serif;font-size:1.18rem;font-weight:700;color:var(--brand-accent);"><span dir="rtl">«سَيْفٌ ... وَمِحْرَابٌ ... وَدَمْعَةُ عَابِدٍ»</span></p>
              <p style="margin:0 0 6px;font-size:0.86rem;color:var(--text-muted);">Liputan: Mukadimah, Bab 1–12 &amp; Penutup (MS 7 – MS 374 • 88 Subtajuk Fokus)</p>
              <p style="margin:0;font-size:0.88rem;color:var(--text-body);">Penyusun Web-PWA: <strong style="color:var(--brand-primary);">@Nagieb.SY</strong></p>
            </div>
          </div>
          <ul style="padding-left:1.2em;font-size:0.9rem;color:var(--text-body);margin:0 0 14px;">
            <li>Menyokong mod bacaan <strong>Melayu</strong>, <strong>Dwibahasa (Melayu + Arab Bertashkil Penuh)</strong>, dan <strong>Arab Sahaja</strong>.</li>
            <li>Mod <strong>Fokus Subtajuk</strong> memaparkan hanya 1–6 halaman bagi setiap subtajuk untuk bacaan selesa tanpa skrol panjang.</li>
            <li>Semua bab, 150 mutiara hikmah, 12 infografik, carian penuh, dan penanda berfungsi <strong>100% luar talian (Offline PWA)</strong>.</li>
          </ul>
          <button type="button" class="btn btn-amber" id="btnInfoToCoverPhil">🎨 Lihat Falsafah Kulit &amp; Epigraf Buku</button>
        `
      );
      document.getElementById('btnInfoToCoverPhil')?.addEventListener('click', openCoverPhilosophyDialog);
    });

    // Back-to-top button
    const fab = document.getElementById('btnBackToTop');
    window.addEventListener('scroll', () => {
      fab?.classList.toggle('visible', window.scrollY > 420);
    }, { passive: true });
    fab?.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }

  let allowProgrammaticCopy = false;

  function enableCopyProtection() {
    const isEditableTarget = (target) =>
      target instanceof Element &&
      Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));

    const protectedMsg = 'ℹ️ Kandungan dilindungi. Sila baca secara terus dalam aplikasi 📖';

    const isInteractiveQuizTarget = (target) =>
      target instanceof Element &&
      Boolean(target.closest('[draggable="true"], .quiz-match-chip, .quiz-match-slot, .quiz-multi-row, .quiz-fill-select'));

    ['copy', 'cut', 'contextmenu', 'dragstart'].forEach((evt) => {
      document.addEventListener(evt, (e) => {
        if (allowProgrammaticCopy || isEditableTarget(e.target)) return;
        if (evt === 'dragstart' && isInteractiveQuizTarget(e.target)) return;
        e.preventDefault();
        if (evt === 'copy' || evt === 'cut' || evt === 'contextmenu') {
          showToast(protectedMsg);
        }
      });
    });

    document.addEventListener('selectstart', (e) => {
      if (allowProgrammaticCopy || isEditableTarget(e.target)) return;
      e.preventDefault();
    });

    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = String(e.key || '').toLowerCase();
      if (['c', 'x', 'a', 's', 'u'].includes(key)) {
        if ((key === 'c' || key === 'x' || key === 'a') && isEditableTarget(e.target)) {
          return;
        }
        e.preventDefault();
        showToast(protectedMsg);
      }
    });
  }

  // ===== 5-TYPE INTERACTIVE QUIZ & LOCKED SKEMA ENGINE =====
  const QUIZ_STORAGE_KEY = 'manhajiah_quiz_v2';
  const QUIZ_TYPE_LABELS = {
    single: 'MCQ Tunggal',
    multi: 'MCQ Multi Jawapan',
    match: 'Padanan A - B',
    tf: 'Betul / Salah',
    fill: 'Isi Tempat Kosong'
  };

  let quizState = loadQuizState();
  let readerQuizExpanded = {};
  let readerSchemaOpen = {};
  let quizDragItem = null;

  function defaultQuizState() {
    return {
      groupId: 'g1',
      answers: {},
      multiDraft: {},
      matchDraft: {},
      fillDraft: {},
      schemaOpen: false
    };
  }

  function loadQuizState() {
    const def = defaultQuizState();
    try {
      const raw = localStorage.getItem(QUIZ_STORAGE_KEY);
      if (!raw) return def;
      const p = JSON.parse(raw);
      return {
        ...def,
        ...p,
        answers: p.answers || {},
        multiDraft: p.multiDraft || {},
        matchDraft: p.matchDraft || {},
        fillDraft: p.fillDraft || {}
      };
    } catch {
      return def;
    }
  }

  function saveQuizState() {
    try { localStorage.setItem(QUIZ_STORAGE_KEY, JSON.stringify(quizState)); } catch {}
  }

  function getQuizItem(qi) {
    const raw = (state.quizItems || [])[qi];
    return raw ? { ...raw, qi } : null;
  }

  function getGroupForChapter(ch) {
    const id = String(ch?.id ?? '');
    return (state.quizGroups || []).find(g => (g.chIds || []).includes(id)) || (state.quizGroups || [])[0] || null;
  }

  function getGroupMeta(groupId) {
    return (state.quizGroups || []).find(g => g.id === groupId) || { id: groupId, short: groupId, title: groupId };
  }

  function getGroupItems(groupId) {
    return (state.quizItems || []).map((item, qi) => ({ ...item, qi })).filter(item => item.groupId === groupId);
  }

  function isSameIntSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    const sa = [...new Set(a.map(Number))].sort((x, y) => x - y);
    const sb = [...new Set(b.map(Number))].sort((x, y) => x - y);
    return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
  }

  function hashMatchShuffle(pairs, qi) {
    const indices = pairs.map((_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = (i * 7 + qi * 13 + 3) % (i + 1);
      const tmp = indices[i];
      indices[i] = indices[j];
      indices[j] = tmp;
    }
    if (indices.length > 1 && indices.every((v, i) => v === i)) {
      const tmp = indices[0];
      indices[0] = indices[1];
      indices[1] = tmp;
    }
    return indices;
  }

  function isQuizAnswered(item) {
    const ans = quizState.answers[item.qi];
    return ans !== undefined && ans !== null;
  }

  function isQuizCorrect(item) {
    const ans = quizState.answers[item.qi];
    if (ans === undefined || ans === null) return false;
    if (item.type === 'single') return ans === item.ans;
    if (item.type === 'multi') return isSameIntSet(ans, item.ans);
    if (item.type === 'match') {
      return Array.isArray(ans) && item.pairs.length === ans.length && item.pairs.every((_, i) => ans[i] === i);
    }
    if (item.type === 'tf') return ans === item.ans;
    if (item.type === 'fill') {
      return Array.isArray(ans) && item.blanks.every((b, bi) => ans[bi] === b.ans);
    }
    return false;
  }

  function computeGroupStats(groupId) {
    const items = getGroupItems(groupId);
    let answered = 0;
    let correct = 0;
    items.forEach(item => {
      if (isQuizAnswered(item)) answered++;
      if (isQuizCorrect(item)) correct++;
    });
    const total = items.length;
    const pct = total ? Math.round((correct / total) * 100) : 0;
    const allDone = total > 0 && answered >= total;
    return { total, answered, correct, pct, allDone, remaining: Math.max(0, total - answered) };
  }

  function computeOverallQuizStats() {
    const items = state.quizItems || [];
    const total = items.length;
    let answered = 0;
    let correct = 0;
    items.forEach((raw, qi) => {
      const item = { ...raw, qi };
      if (isQuizAnswered(item)) answered++;
      if (isQuizCorrect(item)) correct++;
    });
    const pct = total ? Math.round((correct / total) * 100) : 0;
    return { total, answered, correct, pct };
  }

  function getMultiDraft(item) {
    const cur = quizState.multiDraft[item.qi];
    if (Array.isArray(cur)) return [...cur];
    const sub = quizState.answers[item.qi];
    return Array.isArray(sub) ? [...sub] : [];
  }

  function getMatchDraft(item) {
    const cur = quizState.matchDraft[item.qi];
    if (cur && Array.isArray(cur.slots) && cur.slots.length === item.pairs.length) {
      return { slots: [...cur.slots], activeChip: cur.activeChip ?? null };
    }
    const sub = quizState.answers[item.qi];
    if (Array.isArray(sub) && sub.length === item.pairs.length) {
      return { slots: [...sub], activeChip: null };
    }
    return { slots: item.pairs.map(() => null), activeChip: null };
  }

  function getFillDraft(item) {
    const cur = quizState.fillDraft[item.qi];
    if (Array.isArray(cur) && cur.length === item.blanks.length) return [...cur];
    const sub = quizState.answers[item.qi];
    if (Array.isArray(sub) && sub.length === item.blanks.length) return [...sub];
    return item.blanks.map(() => '');
  }

  function renderFillSentence(item, draft, isSubmitted) {
    const text = String((item.parts && item.parts[0]) || '');
    return text.split(/(\[\d+\])/g).map(tok => {
      const m = tok.match(/^\[(\d+)\]$/);
      if (!m) return escHtml(tok);
      const bi = Number(m[1]);
      const blank = item.blanks[bi];
      if (!blank) return '';
      const selVal = draft[bi] !== '' && draft[bi] !== undefined ? Number(draft[bi]) : '';
      let cls = 'quiz-fill-select';
      if (isSubmitted) cls += selVal === blank.ans ? ' is-correct' : ' is-wrong';
      const optsHtml = [`<option value="">-- Pilih --</option>`]
        .concat(blank.opts.map((opt, oi) => `<option value="${oi}" ${selVal === oi ? 'selected' : ''}>${escHtml(opt)}</option>`))
        .join('');
      return `<select class="${cls}" data-fill-q="${item.qi}" data-blank="${bi}" aria-label="Isian ${bi + 1}">${optsHtml}</select>`;
    }).join('');
  }

  function formatSchemaAns(item) {
    if (item.type === 'single') return `<strong>${String.fromCharCode(65 + item.ans)}. ${escHtml(item.opts[item.ans])}</strong>`;
    if (item.type === 'multi') return item.ans.map(i => `<strong>[${String.fromCharCode(65 + i)}] ${escHtml(item.opts[i])}</strong>`).join(', ');
    if (item.type === 'match') return item.pairs.map(p => `<span><strong>${escHtml(p.a)}</strong> → ${escHtml(p.b)}</span>`).join(' • ');
    if (item.type === 'tf') return `<strong>${item.ans ? 'BETUL' : 'SALAH'}</strong>`;
    if (item.type === 'fill') return item.blanks.map((b, bi) => `<span>(${bi + 1}) <strong>${escHtml(b.opts[b.ans])}</strong></span>`).join(' • ');
    return '';
  }

  function renderSchemaCardHtml(groupId, context) {
    const meta = getGroupMeta(groupId);
    const items = getGroupItems(groupId);
    const closeAttr = context === 'tab' ? 'data-quiz-close-tab-schema="1"' : `data-quiz-close-reader-schema="${groupId}"`;
    return `
      <div class="fq-schema-card" role="region" aria-label="Skema Jawapan">
        <div class="fq-schema-head">
          <strong>🔓 Skema Jawapan Rasmi — ${escHtml(meta.title)} (${items.length} Soalan)</strong>
          <button type="button" class="fq-btn" ${closeAttr}>Tutup Skema</button>
        </div>
        ${items.map((item, idx) => `
          <div class="fq-schema-item">
            <div><strong>${idx + 1}. [${escHtml(QUIZ_TYPE_LABELS[item.type] || item.type)}]</strong> ${escHtml(item.q)}</div>
            <div style="margin-top:4px;">Jawapan: ${formatSchemaAns(item)}</div>
            <div style="margin-top:3px;color:var(--text-muted);"><em>Huraian:</em> ${escHtml(item.exp)}</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderQuizCardsHtml(items) {
    return items.map((item, idx) => {
      const answered = isQuizAnswered(item);
      const correct = isQuizCorrect(item);
      const submitted = quizState.answers[item.qi];
      let bodyHtml = '';

      if (item.type === 'single') {
        bodyHtml = `<div class="quiz-opts">` + item.opts.map((o, oi) => {
          let cls = 'quiz-opt';
          if (answered) {
            if (oi === item.ans) cls += ' correct';
            else if (oi === submitted) cls += ' wrong';
          }
          return `<button type="button" class="${cls}" data-single-q="${item.qi}" data-opt="${oi}">${String.fromCharCode(65 + oi)}. ${escHtml(o)}</button>`;
        }).join('') + `</div>`;
      } else if (item.type === 'multi') {
        const draft = getMultiDraft(item);
        const rowsHtml = item.opts.map((o, oi) => {
          const checked = draft.includes(oi);
          let cls = 'quiz-multi-row';
          if (answered) {
            if (item.ans.includes(oi)) cls += ' is-correct';
            else if (checked) cls += ' is-wrong';
          }
          return `
            <label class="${cls}">
              <input type="checkbox" data-multi-q="${item.qi}" data-opt="${oi}" ${checked ? 'checked' : ''} />
              <span>${String.fromCharCode(65 + oi)}. ${escHtml(o)}</span>
            </label>
          `;
        }).join('');
        bodyHtml = `
          <div class="quiz-multi-list">${rowsHtml}</div>
          <div class="quiz-actions-row">
            <button type="button" class="fq-btn primary" data-check-multi="${item.qi}">✓ Semak Pilihan</button>
          </div>
        `;
      } else if (item.type === 'match') {
        const draft = getMatchDraft(item);
        const usedSet = new Set(draft.slots.filter(v => v !== null));
        const poolOrder = hashMatchShuffle(item.pairs, item.qi);
        const rowsHtml = item.pairs.map((pair, ai) => {
          const chosenBi = draft.slots[ai];
          let slotCls = 'quiz-match-slot';
          if (answered) slotCls += chosenBi === ai ? ' is-correct' : ' is-wrong';
          const slotInner = chosenBi !== null
            ? `<span><strong>${escHtml(item.pairs[chosenBi].b)}</strong></span>
               <button type="button" class="fq-btn" data-match-clear="${item.qi}" data-slot="${ai}" title="Kosongkan padanan">✕</button>`
            : `<span style="color:var(--text-muted);">Klik atau seret jawapan B ke sini</span>`;
          const fixHint = answered && chosenBi !== ai
            ? `<div class="quiz-match-fix">✔ Padanan tepat: ${escHtml(pair.b)}</div>`
            : '';
          return `
            <div class="quiz-match-row">
              <div class="quiz-match-a">${ai + 1}. ${escHtml(pair.a)}</div>
              <div class="${slotCls}" data-match-slot="${item.qi}" data-slot="${ai}">
                ${slotInner}
                ${fixHint}
              </div>
            </div>
          `;
        }).join('');
        const chipsHtml = poolOrder.map(bi => {
          const isUsed = usedSet.has(bi);
          const isActive = draft.activeChip === bi;
          return `
            <button type="button" draggable="true" class="quiz-match-chip ${isActive ? 'active' : ''}" data-match-chip="${item.qi}" data-chip="${bi}" ${isUsed ? 'disabled style="opacity:0.45;"' : ''}>
              ${escHtml(item.pairs[bi].b)}
            </button>
          `;
        }).join('');
        bodyHtml = `
          <div class="quiz-match-board">
            ${rowsHtml}
            <div class="quiz-match-pool" aria-label="Pilihan B">${chipsHtml}</div>
          </div>
          <div class="quiz-actions-row">
            <button type="button" class="fq-btn primary" data-check-match="${item.qi}">✓ Semak Padanan</button>
            <button type="button" class="fq-btn" data-reset-match="${item.qi}">↺ Kosongkan</button>
          </div>
        `;
      } else if (item.type === 'tf') {
        const bCls = answered ? (item.ans === true ? 'quiz-tf-btn is-correct' : (submitted === true ? 'quiz-tf-btn is-wrong' : 'quiz-tf-btn')) : 'quiz-tf-btn';
        const sCls = answered ? (item.ans === false ? 'quiz-tf-btn is-correct' : (submitted === false ? 'quiz-tf-btn is-wrong' : 'quiz-tf-btn')) : 'quiz-tf-btn';
        bodyHtml = `
          <div class="quiz-tf-group">
            <button type="button" class="${bCls}" data-tf-q="${item.qi}" data-val="true">✓ BETUL</button>
            <button type="button" class="${sCls}" data-tf-q="${item.qi}" data-val="false">✕ SALAH</button>
          </div>
        `;
      } else if (item.type === 'fill') {
        const draft = getFillDraft(item);
        bodyHtml = `
          <div class="quiz-fill-box">${renderFillSentence(item, draft, answered)}</div>
          <div class="quiz-actions-row">
            <button type="button" class="fq-btn primary" data-check-fill="${item.qi}">✓ Semak Isian</button>
          </div>
        `;
      }

      const expHtml = answered ? `
        <div class="quiz-exp ${correct ? 'ok' : 'err'}">
          <strong>${correct ? '✔ Tepat!' : '✘ Kurang tepat.'}</strong> ${escHtml(item.exp)}
        </div>
      ` : '';

      return `
        <article class="quiz-card" data-quiz-card="${item.qi}">
          <div class="quiz-card-top">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
              <span class="quiz-qnum">Soalan ${idx + 1}</span>
              <span class="quiz-type-badge">${escHtml(QUIZ_TYPE_LABELS[item.type] || item.type)}</span>
            </div>
            <span class="quiz-topic-tag">${escHtml(item.topic || '')}</span>
          </div>
          <div class="quiz-qtext">${escHtml(item.q)}</div>
          ${bodyHtml}
          ${expHtml}
        </article>
      `;
    }).join('');
  }

  function openQuizLockModal(groupId) {
    const meta = getGroupMeta(groupId);
    const st = computeGroupStats(groupId);
    const pctDone = st.total ? Math.round((st.answered / st.total) * 100) : 0;
    const dlg = document.getElementById('quizLockModal');
    const body = document.getElementById('quizLockModalBody');
    if (!dlg || !body) return;
    body.innerHTML = `
      <p style="margin:0 0 12px;">
        Skema Jawapan untuk <strong>${escHtml(meta.title)}</strong> dikunci terlebih dahulu sehingga semua <strong>${st.total} soalan</strong> dijawab.
        Kemajuan anda: <strong>${st.answered} / ${st.total}</strong> (${st.remaining} soalan lagi berbaki).
      </p>
      <div class="fq-lock-bar-wrap" style="margin-bottom:14px;"><div class="fq-lock-bar" style="width:${pctDone}%"></div></div>
      <div style="display:flex;justify-content:flex-end;">
        <button type="button" class="fq-btn primary" id="confirmLockModalBtn">Teruskan Menjawab</button>
      </div>
    `;
    body.querySelector('#confirmLockModalBtn')?.addEventListener('click', () => dlg.close());
    dlg.showModal();
  }

  function resetGroupQuiz(groupId) {
    getGroupItems(groupId).forEach(item => {
      delete quizState.answers[item.qi];
      delete quizState.multiDraft[item.qi];
      delete quizState.matchDraft[item.qi];
      delete quizState.fillDraft[item.qi];
    });
    if (groupId === quizState.groupId) quizState.schemaOpen = false;
    readerSchemaOpen[groupId] = false;
    saveQuizState();
    renderAllQuizViews();
  }

  function bindQuizDelegation(rootEl) {
    if (!rootEl || rootEl.dataset.quizBound === '1') return;
    rootEl.dataset.quizBound = '1';

    rootEl.addEventListener('click', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      const singleBtn = target.closest('[data-single-q]');
      if (singleBtn) {
        quizState.answers[Number(singleBtn.dataset.singleQ)] = Number(singleBtn.dataset.opt);
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const multiBtn = target.closest('[data-check-multi]');
      if (multiBtn) {
        const qi = Number(multiBtn.dataset.checkMulti);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getMultiDraft(item);
        if (!draft.length) { showToast('Sila pilih sekurang-kurangnya satu jawapan.'); return; }
        quizState.answers[qi] = [...draft].sort((a, b) => a - b);
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const chipBtn = target.closest('[data-match-chip]');
      if (chipBtn) {
        const qi = Number(chipBtn.dataset.matchChip);
        const chipIdx = Number(chipBtn.dataset.chip);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getMatchDraft(item);
        draft.activeChip = draft.activeChip === chipIdx ? null : chipIdx;
        quizState.matchDraft[qi] = draft;
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const clearBtn = target.closest('[data-match-clear]');
      if (clearBtn) {
        const qi = Number(clearBtn.dataset.matchClear);
        const slotIdx = Number(clearBtn.dataset.slot);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getMatchDraft(item);
        draft.slots[slotIdx] = null;
        quizState.matchDraft[qi] = draft;
        delete quizState.answers[qi];
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const slotBox = target.closest('[data-match-slot]');
      if (slotBox) {
        const qi = Number(slotBox.dataset.matchSlot);
        const slotIdx = Number(slotBox.dataset.slot);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getMatchDraft(item);
        if (draft.activeChip !== null) {
          draft.slots = draft.slots.map(v => (v === draft.activeChip ? null : v));
          draft.slots[slotIdx] = draft.activeChip;
          draft.activeChip = null;
          quizState.matchDraft[qi] = draft;
          delete quizState.answers[qi];
          saveQuizState();
          renderAllQuizViews();
        }
        return;
      }

      const checkMatchBtn = target.closest('[data-check-match]');
      if (checkMatchBtn) {
        const qi = Number(checkMatchBtn.dataset.checkMatch);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getMatchDraft(item);
        if (draft.slots.some(v => v === null)) { showToast('Sila lengkapkan semua padanan A → B terlebih dahulu.'); return; }
        quizState.answers[qi] = [...draft.slots];
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const resetMatchBtn = target.closest('[data-reset-match]');
      if (resetMatchBtn) {
        const qi = Number(resetMatchBtn.dataset.resetMatch);
        const item = getQuizItem(qi);
        if (!item) return;
        quizState.matchDraft[qi] = { slots: item.pairs.map(() => null), activeChip: null };
        delete quizState.answers[qi];
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const tfBtn = target.closest('[data-tf-q]');
      if (tfBtn) {
        quizState.answers[Number(tfBtn.dataset.tfQ)] = tfBtn.dataset.val === 'true';
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const fillBtn = target.closest('[data-check-fill]');
      if (fillBtn) {
        const qi = Number(fillBtn.dataset.checkFill);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getFillDraft(item);
        if (draft.some(v => v === '' || v === null || v === undefined)) { showToast('Sila isi semua tempat kosong sebelum menyemak.'); return; }
        quizState.answers[qi] = draft.map(Number);
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const closeTabSchema = target.closest('[data-quiz-close-tab-schema]');
      if (closeTabSchema) {
        quizState.schemaOpen = false;
        saveQuizState();
        renderAllQuizViews();
        return;
      }

      const closeReaderSchema = target.closest('[data-quiz-close-reader-schema]');
      if (closeReaderSchema) {
        readerSchemaOpen[closeReaderSchema.dataset.quizCloseReaderSchema] = false;
        renderAllQuizViews();
      }
    });

    rootEl.addEventListener('change', (e) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;

      const multiChk = target.closest('[data-multi-q]');
      if (multiChk && multiChk instanceof HTMLInputElement) {
        const qi = Number(multiChk.dataset.multiQ);
        const opt = Number(multiChk.dataset.opt);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = new Set(getMultiDraft(item));
        if (multiChk.checked) draft.add(opt);
        else draft.delete(opt);
        quizState.multiDraft[qi] = [...draft];
        delete quizState.answers[qi];
        saveQuizState();
        return;
      }

      const fillSel = target.closest('[data-fill-q]');
      if (fillSel && fillSel instanceof HTMLSelectElement) {
        const qi = Number(fillSel.dataset.fillQ);
        const bi = Number(fillSel.dataset.blank);
        const item = getQuizItem(qi);
        if (!item) return;
        const draft = getFillDraft(item);
        draft[bi] = fillSel.value === '' ? '' : Number(fillSel.value);
        quizState.fillDraft[qi] = draft;
        delete quizState.answers[qi];
        saveQuizState();
      }
    });

    rootEl.addEventListener('dragstart', (e) => {
      const chip = e.target instanceof Element ? e.target.closest('[data-match-chip]') : null;
      if (!chip) return;
      quizDragItem = { qi: Number(chip.dataset.matchChip), chip: Number(chip.dataset.chip) };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(chip.dataset.chip));
      }
    });

    rootEl.addEventListener('dragover', (e) => {
      if (e.target instanceof Element && e.target.closest('[data-match-slot]')) e.preventDefault();
    });

    rootEl.addEventListener('drop', (e) => {
      const slot = e.target instanceof Element ? e.target.closest('[data-match-slot]') : null;
      if (!slot || !quizDragItem) return;
      e.preventDefault();
      const qi = Number(slot.dataset.matchSlot);
      if (quizDragItem.qi !== qi) return;
      const slotIdx = Number(slot.dataset.slot);
      const item = getQuizItem(qi);
      if (!item) return;
      const draft = getMatchDraft(item);
      draft.slots = draft.slots.map(v => (v === quizDragItem.chip ? null : v));
      draft.slots[slotIdx] = quizDragItem.chip;
      draft.activeChip = null;
      quizState.matchDraft[qi] = draft;
      delete quizState.answers[qi];
      quizDragItem = null;
      saveQuizState();
      renderAllQuizViews();
    });
  }

  function renderQuizTab() {
    const scorePill = document.getElementById('quizScorePill');
    const dash = document.getElementById('quizDashboard');
    const activeMetaEl = document.getElementById('quizActiveMeta');
    const schemaBtn = document.getElementById('btnQuizSchemaToggle');
    const schemaBox = document.getElementById('quizSchemaBox');
    const container = document.getElementById('quizContainer');
    if (!container || !(state.quizGroups || []).length) return;

    const ov = computeOverallQuizStats();
    if (scorePill) scorePill.textContent = `Keseluruhan: ${ov.correct} / ${ov.total} (${ov.pct}%)`;

    if (dash) {
      dash.innerHTML = (state.quizGroups || []).map(g => {
        const st = computeGroupStats(g.id);
        const isAct = g.id === quizState.groupId;
        const barW = st.total ? Math.round((st.answered / st.total) * 100) : 0;
        return `
          <button type="button" class="fq-dash-card ${isAct ? 'active' : ''}" data-quiz-group="${g.id}">
            <div class="fq-dash-top">
              <span class="fq-dash-title">${escHtml(g.short)}</span>
              <span class="fq-dash-pct">${st.correct}/${st.total} (${st.pct}%)</span>
            </div>
            <div class="fq-dash-sub">Dijawab: ${st.answered}/${st.total} • ${st.allDone ? '🔓 Terbuka' : '🔒 Dikunci'}</div>
            <div class="fq-bar-wrap"><div class="fq-bar-fill" style="width:${barW}%"></div></div>
          </button>
        `;
      }).join('');
      dash.querySelectorAll('[data-quiz-group]').forEach(btn => {
        btn.addEventListener('click', () => {
          quizState.groupId = btn.dataset.quizGroup;
          quizState.schemaOpen = false;
          saveQuizState();
          renderAllQuizViews();
        });
      });
    }

    const gid = quizState.groupId;
    const meta = getGroupMeta(gid);
    const items = getGroupItems(gid);
    const st = computeGroupStats(gid);

    if (schemaBtn) {
      if (st.allDone) {
        schemaBtn.className = quizState.schemaOpen ? 'fq-btn primary' : 'fq-btn';
        schemaBtn.setAttribute('aria-disabled', 'false');
        schemaBtn.textContent = quizState.schemaOpen ? 'Tutup Skema Jawapan' : '🔓 Buka Skema Jawapan';
      } else {
        schemaBtn.className = 'fq-btn is-locked';
        schemaBtn.setAttribute('aria-disabled', 'true');
        schemaBtn.textContent = `🔒 Skema Jawapan (${st.answered}/${st.total})`;
      }
    }

    if (activeMetaEl) {
      activeMetaEl.innerHTML = `
        <div>
          <strong>${escHtml(meta.title)}</strong>
          <div style="font-size:0.84rem;color:var(--text-muted);">Kemajuan: <strong>${st.answered}/${st.total}</strong> dijawab · Skor: <strong>${st.correct}/${st.total} (${st.pct}%)</strong></div>
        </div>
        <div class="fq-head-actions">
          <button type="button" class="fq-btn" id="resetActiveQuizGroupBtn">🔄 Reset Set Ini</button>
        </div>
      `;
      activeMetaEl.querySelector('#resetActiveQuizGroupBtn')?.addEventListener('click', () => resetGroupQuiz(gid));
    }

    if (schemaBox) {
      if (st.allDone && quizState.schemaOpen) {
        schemaBox.innerHTML = renderSchemaCardHtml(gid, 'tab');
        schemaBox.hidden = false;
      } else {
        schemaBox.innerHTML = '';
        schemaBox.hidden = true;
      }
    }

    container.innerHTML = renderQuizCardsHtml(items);
    bindQuizDelegation(container);
  }

  function renderReaderEndQuiz(ch) {
    const mount = document.getElementById('readerEndQuiz');
    if (!mount || !ch || !(state.quizGroups || []).length) return;
    const g = getGroupForChapter(ch);
    if (!g) { mount.innerHTML = ''; return; }
    const items = getGroupItems(g.id);
    const st = computeGroupStats(g.id);
    const sections = typeof getChapterSections === 'function' ? getChapterSections(ch) : [];
    const isEnd = state.focusMode !== 'subtopic' || sections.length <= 1 || state.currentSectionIdx >= sections.length - 1;
    const expanded = readerQuizExpanded[g.id] !== undefined ? readerQuizExpanded[g.id] : isEnd;
    const schemaOpen = Boolean(st.allDone && readerSchemaOpen[g.id]);

    mount.innerHTML = `
      <section class="chapter-end-quiz-box" data-reader-quiz-group="${g.id}" aria-label="Kuiz Pengukuhan Bab">
        <div class="chapter-end-quiz-head">
          <div>
            <span class="quiz-qnum">UJIAN PENGUKUHAN TAMAT BAB · 5 JENIS SOALAN</span>
            <h3>${escHtml(g.title)}</h3>
            <p>Dijawab: <strong>${st.answered}/${st.total}</strong> · Skor: <strong>${st.correct}/${st.total} (${st.pct}%)</strong></p>
          </div>
          <div class="fq-head-actions">
            <button type="button" class="fq-btn" data-rq-toggle="${g.id}">${expanded ? '▲ Tutup Soalan' : `📝 Jawab Soalan (${st.total})`}</button>
            <button type="button" class="fq-btn ${st.allDone ? (schemaOpen ? 'primary' : '') : 'is-locked'}" data-rq-schema="${g.id}" aria-disabled="${st.allDone ? 'false' : 'true'}">${st.allDone ? (schemaOpen ? 'Tutup Skema' : '🔓 Skema Jawapan') : `🔒 Skema (${st.answered}/${st.total})`}</button>
            <button type="button" class="fq-btn primary" data-rq-open-tab="${g.id}">📊 Tab Kuiz</button>
          </div>
        </div>
        ${expanded ? `<div style="margin-top:14px;">${schemaOpen ? renderSchemaCardHtml(g.id, 'reader') : ''}<div class="fq-list">${renderQuizCardsHtml(items)}</div></div>` : ''}
      </section>
    `;

    mount.querySelector('[data-rq-toggle]')?.addEventListener('click', () => {
      readerQuizExpanded[g.id] = !expanded;
      renderAllQuizViews();
    });
    mount.querySelector('[data-rq-schema]')?.addEventListener('click', () => {
      if (!st.allDone) { openQuizLockModal(g.id); return; }
      readerSchemaOpen[g.id] = !readerSchemaOpen[g.id];
      readerQuizExpanded[g.id] = true;
      renderAllQuizViews();
    });
    mount.querySelector('[data-rq-open-tab]')?.addEventListener('click', () => {
      quizState.groupId = g.id;
      saveQuizState();
      switchView('kuiz');
    });
    bindQuizDelegation(mount);
  }

  function renderAllQuizViews() {
    const keepY = window.scrollY;
    renderQuizTab();
    const ch = state.chapterCache.get(state.currentChapterId);
    if (ch) renderReaderEndQuiz(ch);
    requestAnimationFrame(() => {
      if (Math.abs(window.scrollY - keepY) > 2) window.scrollTo({ top: keepY, behavior: 'instant' });
    });
  }

  // --- Bootstrap ---
  async function init() {
    enableCopyProtection();
    initThemeToggle();
    initDialogFallback();
    initPwa();
    loadBookmarks();

    // Restore user preferences
    applyFontScale(parseFloat(readLS(STORAGE_KEYS.FONT_SCALE, '1.0')));
    const savedMode = readLS(STORAGE_KEYS.READ_MODE, 'melayu');
    if (['melayu', 'dwibahasa', 'arab'].includes(savedMode)) {
      state.readMode = savedMode;
      document.querySelectorAll('.mode-btn[data-mode]').forEach((b) => b.classList.toggle('active', b.dataset.mode === savedMode));
    }
    state.showTasykil = readLS(STORAGE_KEYS.TASYKIL, '1') !== '0';
    state.arVoice = readLS(STORAGE_KEYS.AR_VOICE, '') || '';
    state.ttsRate = Number(readLS(STORAGE_KEYS.TTS_RATE, '0.95')) || 0.95;
    const savedFocus = readLS(STORAGE_KEYS.FOCUS_MODE, 'subtopic');
    state.focusMode = savedFocus === 'all' ? 'all' : 'subtopic';

    syncSidebarMount();
    bindEvents();
    loadR2AudioManifest();
    renderVoiceBar();

    try {
      const [mRes, qRes, fRes, iRes, pRes, kRes] = await Promise.all([
        fetch('./data/chapters.json'),
        fetch('./data/quotes_hikmah.json'),
        fetch('./data/footnotes.json'),
        fetch('./data/infografik_manhajiah.json'),
        fetch('./data/gagasan_pbi.json'),
        fetch('./data/quiz_manhajiah.json'),
      ]);
      state.manifest = await mRes.json();
      state.quotes = await qRes.json();
      state.footnotes = await fRes.json();
      state.infografikData = await iRes.json();
      state.gagasanPbi = await pRes.json();
      const quizJson = await kRes.json();
      state.quizGroups = quizJson.groups || [];
      state.quizItems = quizJson.questions || [];
      window.__MANHAJIAH_QUIZ_DATA__ = quizJson;

      renderBeranda();
      renderQuotesView();
      renderInfografikView();
      renderGagasanPbiView();
      renderQuizTab();

      document.getElementById('btnQuizSchemaToggle')?.addEventListener('click', () => {
        const st = computeGroupStats(quizState.groupId);
        if (!st.allDone) { openQuizLockModal(quizState.groupId); return; }
        quizState.schemaOpen = !quizState.schemaOpen;
        saveQuizState();
        renderAllQuizViews();
      });
      document.getElementById('closeQuizLockModal')?.addEventListener('click', () => {
        document.getElementById('quizLockModal')?.close();
      });

      const TRANSLIT_CONSONANTS = [
        ['ا / أ / إ', '— (awal) / ’', 'Aḥmad, Islām, al-Qur’ān, iḥyā’'],
        ['ب', 'b', 'bāb, bay‘ah, al-baqā’'],
        ['ت', 't', 'tarbiyyah, tawḥīd, tabyīn'],
        ['ث', 'th', 'thawābit, al-tsawrah, ḥadīth'],
        ['ج', 'j', 'jihād, jamā‘ah, al-jīl'],
        ['ح', 'ḥ', 'ḥikmah, raḥmah, Muḥammad'],
        ['خ', 'kh', 'khātimah, akhlāq, khilāfah'],
        ['د', 'd', 'da‘wah, al-da‘wiyyah, dīn'],
        ['ذ', 'dh', 'dhikr, badhl, al-nadhīr'],
        ['ر', 'r', 'al-Rashid, rūḥ, risālah'],
        ['ز', 'z', 'zād, zamān, zakāh'],
        ['س', 's', 'siyāsah, salām, sakīnah'],
        ['ش', 'sy', 'syarī‘ah, syūrā, syu‘ūr'],
        ['ص', 'ṣ', 'ṣabr, maṣlaḥah, ikhlāṣ'],
        ['ض', 'ḍ', 'ḍiyā’, farḍ, ḥaḍārah'],
        ['ط', 'ṭ', 'ṭarīq, ṭā‘ah, takhṭīṭ'],
        ['ظ', 'ẓ', 'ẓāhir, niẓām, muḥāfaẓah'],
        ['ع', '‘', 'al-da‘wah, ‘ilm, ‘aqīdah'],
        ['غ', 'gh', 'ghāyah, ghuluw, al-maghrib'],
        ['ف', 'f', 'fiqh, fawz, fardī'],
        ['ق', 'q', 'qiyādah, al-qalb, al-qiyam'],
        ['ك', 'k', 'kitāb, kamāl, ḥikmah'],
        ['ل', 'l', 'li-llāh, al-‘ulūm, lāzim'],
        ['م', 'm', 'manhajiyyah, murabbī, ummah'],
        ['ن', 'n', 'nafs, al-nūr, niẓām'],
        ['هـ', 'h', 'himmah, hidāyah, manhaj'],
        ['و', 'w', 'waḥy, wafā’, watan'],
        ['ي', 'y', 'tarbiyyah, da‘wiyyah, yaqīn'],
        ['ة', 'h / t', 'tarbiyyah (waqaf) · manhajiyyat al-tarbiyah (iḍāfah)'],
        ['ء', '’', 'iḥyā’, ‘ulamā’, al-arā’'],
      ];

      function openTranslitModal() {
        const body = document.getElementById('translitModalBody');
        const dlg = document.getElementById('translitModal');
        if (!body || !dlg) return;
        const half = Math.ceil(TRANSLIT_CONSONANTS.length / 2);
        const renderRows = (rows) => rows.map(([ar, rumi, ex]) => `
          <tr>
            <td class="translit-ar-glyph" dir="rtl" lang="ar">${escHtml(ar)}</td>
            <td><span class="translit-rumi-code">${escHtml(rumi)}</span></td>
            <td><em>${escHtml(ex)}</em></td>
          </tr>
        `).join('');
        body.innerHTML = `
          <div class="translit-intro">
            <h2>Piawaian Transliterasi Arab–Rumi <em>Manhajiyyah al-Tarbiyyah al-Da‘wiyyah</em></h2>
            <p>Aplikasi ini menggunakan sistem transliterasi ilmiah <strong>Akademik Nusantara / JAKIM–DBP</strong> (berasaskan jadual Library of Congress dengan penyesuaian konsonan Melayu seperti <strong>sy</strong> bagi <em>ش</em>), agar bacaan istilah tarbiah haraki dan nama tokoh ulama kekal seragam.</p>
          </div>
          <div>
            <h3 class="translit-section-title">1. Jadual Padanan Konsonan Arab – Rumi (30 Huruf &amp; Tanda)</h3>
            <div class="translit-two-col">
              <div class="translit-table-wrap"><table class="translit-table"><thead><tr><th>Huruf</th><th>Rumi</th><th>Contoh dalam Aplikasi</th></tr></thead><tbody>${renderRows(TRANSLIT_CONSONANTS.slice(0, half))}</tbody></table></div>
              <div class="translit-table-wrap"><table class="translit-table"><thead><tr><th>Huruf</th><th>Rumi</th><th>Contoh dalam Aplikasi</th></tr></thead><tbody>${renderRows(TRANSLIT_CONSONANTS.slice(half))}</tbody></table></div>
            </div>
          </div>
          <div>
            <h3 class="translit-section-title">2. Vokal Pendek, Vokal Panjang (Mad), Diftong &amp; Syaddah</h3>
            <div class="translit-table-wrap">
              <table class="translit-table">
                <thead><tr><th>Kategori</th><th>Tanda / Gabungan</th><th>Padanan Rumi</th><th>Contoh Penggunaan</th></tr></thead>
                <tbody>
                  <tr><td>Vokal Pendek</td><td><span class="translit-ar-glyph" dir="rtl" lang="ar">فَتْحَة · كَسْرَة · ضَمَّة</span></td><td><span class="translit-rumi-code">a · i · u</span></td><td><em>fiqh, ‘ilm, khuluq</em></td></tr>
                  <tr><td>Vokal Panjang (Mad)</td><td><span class="translit-ar-glyph" dir="rtl" lang="ar">ا / ى · ي · و</span></td><td><span class="translit-rumi-code">ā · ī · ū</span></td><td><em>manhajiyyah, tarbiyyah, syūrā</em></td></tr>
                  <tr><td>Diftong</td><td><span class="translit-ar-glyph" dir="rtl" lang="ar">ـَوْ · ـَيْ</span></td><td><span class="translit-rumi-code">aw · ay</span></td><td><em>da‘wah, qawm, bay‘ah</em></td></tr>
                  <tr><td>Syaddah / Tasydīd</td><td>Huruf berganda</td><td><span class="translit-rumi-code">yy, bb, -iyy / -iyyah</span></td><td><em>Muḥammad, manhajiyyah, tarbiyyah</em></td></tr>
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h3 class="translit-section-title">3. Kaedah Penulisan &amp; Penyelarasan Bahasa Melayu</h3>
            <ul class="translit-rules-list">
              <li><strong>Kata Sandang (<em>Alif-Lām</em> / الـ):</strong> Ditulis secara seragam dengan <strong>al-</strong> tanpa asimilasi syamsiah demi menjaga akar kata Arab (cth: <em>al-Rashid</em>, <em>al-Tarbiyyah</em>, <em>al-Da‘wiyyah</em>).</li>
              <li><strong>Pembezaan <em>‘Ayn</em> (‘) dan <em>Hamzah</em> (’):</strong> Konsonan <strong>ع</strong> diwakili koma terbalik membuka (<strong>‘</strong>, cth: <em>da‘wah</em>, <em>murāqabah</em>), manakala hamzah tengah/akhir <strong>ء</strong> diwakili apostrof menutup (<strong>’</strong>, cth: <em>iḥyā’</em>, <em>‘ulamā’</em>).</li>
              <li><strong>Kata Pinjaman DBP vs Istilah Teknikal:</strong> Kata serapan baku DBP dikekalkan selesa dibaca dalam prosa Melayu (<em>al-Quran, hadis, solat, jihad, dakwah, tarbiah</em>), manakala judul, nama tokoh dan istilah khusus Arab menggunakan transliterasi penuh.</li>
            </ul>
          </div>
        `;
        dlg.showModal();
      }
      document.getElementById('openTranslitBtn')?.addEventListener('click', openTranslitModal);
      document.getElementById('closeTranslitModal')?.addEventListener('click', () => document.getElementById('translitModal')?.close());
      document.getElementById('footerCloseTranslitModal')?.addEventListener('click', () => document.getElementById('translitModal')?.close());
    } catch (err) {
      showToast('Gagal memuatkan data buku — pastikan dilancarkan melalui pelayan HTTP.');
      console.error(err);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
