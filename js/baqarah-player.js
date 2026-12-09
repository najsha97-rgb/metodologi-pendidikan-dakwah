(function () {
  'use strict';

  const AUDIO_SRC = './audio/surah-al-baqarah-25m.mp3';
  const LS_TIME = 'baqarah_25m_time_v1';
  const LS_VOL = 'baqarah_25m_vol_v1';
  const LS_LOOP = 'baqarah_25m_loop_v1';

  let audio = null;
  let isOpen = false;
  let isPlaying = false;
  let isSeeking = false;
  let lastSaved = 0;

  let savedVol = 0.72;
  let savedLoop = true;
  let savedTime = 0;
  try {
    const v = parseFloat(localStorage.getItem(LS_VOL));
    if (!Number.isNaN(v) && v >= 0 && v <= 1) savedVol = v;
    const l = localStorage.getItem(LS_LOOP);
    if (l === '0') savedLoop = false;
    const t = parseFloat(localStorage.getItem(LS_TIME));
    if (!Number.isNaN(t) && t > 0 && t < 1500) savedTime = t;
  } catch (_) {}

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function detectDarkTheme() {
    const dt = document.documentElement.getAttribute('data-theme');
    if (dt === 'dark') return true;
    if (dt === 'light') return false;
    if (document.body && document.body.classList.contains('dark')) return true;
    if (document.body && document.body.classList.contains('light')) return false;
    const cs = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') || '';
    if (cs === 'dark') return true;
    if (cs === 'light') return false;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function ensureStyles() {
    if (document.getElementById('bq-player-style')) return;
    const st = document.createElement('style');
    st.id = 'bq-player-style';
    st.textContent = `
      #bq-player-root {
        position: fixed;
        left: 14px;
        bottom: 14px;
        z-index: 950;
        font-family: "Plus Jakarta Sans", "Outfit", system-ui, -apple-system, sans-serif;
        max-width: calc(100vw - 28px);
        box-sizing: border-box;
      }
      #bq-player-root *, #bq-player-root *::before, #bq-player-root *::after {
        box-sizing: border-box;
      }
      #bq-pill-btn {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 9px 14px;
        border-radius: 999px;
        border: 1px solid rgba(212, 175, 55, 0.55);
        background: rgba(11, 24, 38, 0.92);
        color: #f8fafc;
        font-size: 0.82rem;
        font-weight: 700;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        transition: transform 0.18s ease, box-shadow 0.18s ease;
        max-width: 100%;
      }
      #bq-player-root.bq-light #bq-pill-btn {
        background: rgba(255, 252, 244, 0.96);
        color: #0f172a;
        border-color: rgba(180, 83, 9, 0.45);
        box-shadow: 0 8px 22px rgba(15, 23, 42, 0.15);
      }
      #bq-pill-btn:hover {
        transform: translateY(-2px);
      }
      #bq-pill-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #d4af37;
        flex-shrink: 0;
      }
      #bq-player-root.bq-playing #bq-pill-dot {
        background: #10b981;
        box-shadow: 0 0 0 4px rgba(16, 185, 129, 0.28);
      }
      #bq-panel {
        width: 328px;
        max-width: calc(100vw - 28px);
        margin-bottom: 8px;
        padding: 12px 14px;
        border-radius: 16px;
        border: 1px solid rgba(212, 175, 55, 0.48);
        background: rgba(11, 24, 38, 0.96);
        color: #f8fafc;
        box-shadow: 0 14px 34px rgba(0, 0, 0, 0.45);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
      }
      #bq-player-root.bq-light #bq-panel {
        background: rgba(255, 253, 248, 0.98);
        color: #0f172a;
        border-color: rgba(180, 83, 9, 0.4);
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.18);
      }
      #bq-panel[hidden] {
        display: none;
      }
      .bq-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 8px;
      }
      .bq-title {
        font-size: 0.88rem;
        font-weight: 800;
        color: #fde68a;
        line-height: 1.25;
      }
      #bq-player-root.bq-light .bq-title {
        color: #92400e;
      }
      .bq-sub {
        font-size: 0.74rem;
        opacity: 0.78;
        margin-top: 2px;
      }
      .bq-close {
        border: 1px solid rgba(148, 163, 184, 0.35);
        background: transparent;
        color: inherit;
        border-radius: 8px;
        width: 26px;
        height: 26px;
        cursor: pointer;
        font-size: 0.85rem;
        flex-shrink: 0;
      }
      .bq-seek-row {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 8px 0;
      }
      #bq-seek {
        flex: 1;
        min-width: 0;
        accent-color: #d4af37;
        cursor: pointer;
      }
      .bq-time {
        font-size: 0.72rem;
        font-variant-numeric: tabular-nums;
        opacity: 0.85;
        white-space: nowrap;
      }
      .bq-controls {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .bq-btn {
        border: 1px solid rgba(212, 175, 55, 0.45);
        background: rgba(212, 175, 55, 0.16);
        color: inherit;
        border-radius: 10px;
        padding: 6px 11px;
        font-size: 0.78rem;
        font-weight: 700;
        cursor: pointer;
      }
      .bq-btn.active {
        background: rgba(16, 185, 129, 0.24);
        border-color: rgba(16, 185, 129, 0.65);
      }
      .bq-vol-wrap {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        margin-left: auto;
        font-size: 0.76rem;
      }
      #bq-vol {
        width: 68px;
        accent-color: #d4af37;
        cursor: pointer;
      }
      @media print {
        #bq-player-root { display: none !important; }
      }
    `;
    document.head.appendChild(st);
  }

  function ensureAudio() {
    if (audio) return audio;
    audio = new Audio();
    audio.src = AUDIO_SRC;
    audio.preload = 'none';
    audio.loop = savedLoop;
    audio.volume = savedVol;

    audio.addEventListener('loadedmetadata', () => {
      if (savedTime > 0 && audio.duration && savedTime < audio.duration - 2) {
        try { audio.currentTime = savedTime; } catch (_) {}
      }
      syncUI();
    });
    audio.addEventListener('timeupdate', () => {
      if (!isSeeking) syncUI();
      const now = Date.now();
      if (now - lastSaved > 4000) {
        lastSaved = now;
        try { localStorage.setItem(LS_TIME, String(Math.floor(audio.currentTime || 0))); } catch (_) {}
      }
    });
    audio.addEventListener('play', () => {
      isPlaying = true;
      syncUI();
    });
    audio.addEventListener('pause', () => {
      isPlaying = false;
      try { localStorage.setItem(LS_TIME, String(Math.floor(audio.currentTime || 0))); } catch (_) {}
      syncUI();
    });
    audio.addEventListener('ended', () => {
      if (!audio.loop) {
        isPlaying = false;
        syncUI();
      }
    });
    return audio;
  }

  let rootEl = null;
  function syncThemeClass() {
    if (!rootEl) return;
    rootEl.classList.toggle('bq-light', !detectDarkTheme());
  }

  function syncUI() {
    if (!rootEl) return;
    rootEl.classList.toggle('bq-playing', isPlaying);
    const panel = document.getElementById('bq-panel');
    const pillText = document.getElementById('bq-pill-text');
    const playBtn = document.getElementById('bq-play-btn');
    const loopBtn = document.getElementById('bq-loop-btn');
    const seek = document.getElementById('bq-seek');
    const timeEl = document.getElementById('bq-time-lbl');
    const vol = document.getElementById('bq-vol');

    if (panel) panel.hidden = !isOpen;
    if (pillText) {
      pillText.textContent = isPlaying
        ? 'Sedang Dimainkan · Al-Baqarah'
        : 'Surah al-Baqarah (25m)';
    }
    if (playBtn) {
      playBtn.textContent = isPlaying ? '⏸ Jeda' : '▶ Mainkan';
    }
    if (loopBtn) {
      loopBtn.classList.toggle('active', savedLoop);
      loopBtn.textContent = savedLoop ? '🔁 Ulang: ON' : '🔁 Ulang: OFF';
    }
    if (vol) vol.value = String(Math.round(savedVol * 100));

    const cur = audio ? (audio.currentTime || savedTime || 0) : savedTime;
    const dur = (audio && Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : 1500;
    if (seek) {
      seek.max = String(Math.floor(dur));
      seek.value = String(Math.floor(Math.min(cur, dur)));
    }
    if (timeEl) {
      timeEl.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
    }
  }

  function togglePlay() {
    const a = ensureAudio();
    if (!a.paused) {
      a.pause();
      return;
    }
    const p = a.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {
        isPlaying = false;
        syncUI();
      });
    }
  }

  function initPlayer() {
    if (document.getElementById('bq-player-root')) return;
    ensureStyles();

    rootEl = document.createElement('div');
    rootEl.id = 'bq-player-root';
    rootEl.setAttribute('role', 'region');
    rootEl.setAttribute('aria-label', 'Pemain Audio Surah al-Baqarah 25 Minit');
    rootEl.innerHTML = `
      <div id="bq-panel" hidden>
        <div class="bq-head">
          <div>
            <div class="bq-title">📖 Surah al-Baqarah (0–25 Minit)</div>
            <div class="bq-sub">Syeikh Mishary Rashid al-Afasy · Luar Talian</div>
          </div>
          <button type="button" class="bq-close" id="bq-min-btn" title="Kecilkan pemain" aria-label="Kecilkan pemain">▾</button>
        </div>
        <div class="bq-seek-row">
          <input type="range" id="bq-seek" min="0" max="1500" step="1" value="${Math.floor(savedTime)}" aria-label="Kedudukan bacaan" />
          <span class="bq-time" id="bq-time-lbl">${fmtTime(savedTime)} / 25:00</span>
        </div>
        <div class="bq-controls">
          <button type="button" class="bq-btn" id="bq-play-btn">▶ Mainkan</button>
          <button type="button" class="bq-btn active" id="bq-loop-btn">🔁 Ulang: ON</button>
          <label class="bq-vol-wrap" title="Kelantangan">
            <span aria-hidden="true">🔊</span>
            <input type="range" id="bq-vol" min="0" max="100" value="${Math.round(savedVol * 100)}" aria-label="Kelantangan suara" />
          </label>
        </div>
      </div>
      <button type="button" id="bq-pill-btn" title="Buka pemain audio Surah al-Baqarah (25 Minit · Mishary al-Afasy)">
        <span id="bq-pill-dot" aria-hidden="true"></span>
        <span aria-hidden="true">📖</span>
        <span id="bq-pill-text">Surah al-Baqarah (25m)</span>
      </button>
    `;
    document.body.appendChild(rootEl);

    document.getElementById('bq-pill-btn').addEventListener('click', () => {
      isOpen = !isOpen;
      if (isOpen && !audio && !isPlaying) {
        // Keep ready cleanly without auto-downloading until play, just open panel
      }
      syncUI();
    });
    document.getElementById('bq-min-btn').addEventListener('click', () => {
      isOpen = false;
      syncUI();
    });
    document.getElementById('bq-play-btn').addEventListener('click', togglePlay);
    document.getElementById('bq-loop-btn').addEventListener('click', () => {
      savedLoop = !savedLoop;
      try { localStorage.setItem(LS_LOOP, savedLoop ? '1' : '0'); } catch (_) {}
      if (audio) audio.loop = savedLoop;
      syncUI();
    });
    document.getElementById('bq-vol').addEventListener('input', (e) => {
      savedVol = Math.max(0, Math.min(1, parseInt(e.target.value, 10) / 100));
      try { localStorage.setItem(LS_VOL, String(savedVol)); } catch (_) {}
      if (audio) audio.volume = savedVol;
    });
    const seekEl = document.getElementById('bq-seek');
    seekEl.addEventListener('input', () => {
      isSeeking = true;
      const val = parseFloat(seekEl.value) || 0;
      savedTime = val;
      const dur = (audio && Number.isFinite(audio.duration) && audio.duration > 0) ? audio.duration : 1500;
      const timeEl = document.getElementById('bq-time-lbl');
      if (timeEl) timeEl.textContent = fmtTime(val) + ' / ' + fmtTime(dur);
    });
    seekEl.addEventListener('change', () => {
      const val = parseFloat(seekEl.value) || 0;
      savedTime = val;
      try { localStorage.setItem(LS_TIME, String(Math.floor(val))); } catch (_) {}
      if (audio && audio.readyState >= 1) {
        try { audio.currentTime = val; } catch (_) {}
      }
      isSeeking = false;
    });

    syncThemeClass();
    syncUI();

    if (typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(syncThemeClass);
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
      if (document.body) obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    }
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncThemeClass);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPlayer);
  } else {
    initPlayer();
  }
})();
