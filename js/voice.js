/* BookNest — offline voice reflection recorder & safe playback controller.
   - Uses browser MediaRecorder + getUserMedia (no external services or cloud uploads).
   - Caps recordings at 3 minutes (MAX_VOICE_SECONDS).
   - Always stops microphone tracks on stop, cancel, error, or sheet closure.
   - Enforces single-active-player and cleans up Object URLs deterministically. */

export const MAX_VOICE_SECONDS = 180;

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

export function voiceSupported() {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function pickMimeType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  for (const m of MIME_CANDIDATES) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
  }
  return '';
}

export function audioExtForMime(mime = '') {
  const m = String(mime).toLowerCase();
  if (m.includes('mp4') || m.includes('aac')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  return 'webm';
}

function friendlyMicError(err) {
  const name = err && err.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'Microphone permission was blocked. Allow microphone access in your browser settings, or write your reflection instead.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found on this device. You can still write your reflection.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your microphone is busy in another app. Close the other app or write your reflection instead.';
  }
  if (name === 'NotSupportedError') {
    return 'Voice recording isn’t supported in this browser. You can write your reflection instead.';
  }
  return (err && err.message) || 'Could not start the microphone. You can write your reflection instead.';
}

/** Create an isolated recorder lifecycle. Always call `dispose()` when the UI closes. */
export function createVoiceRecorder({
  maxSeconds = MAX_VOICE_SECONDS,
  onState = () => {},
  onTick = () => {},
  onLevel = () => {},
  onAutoStop = () => {},
  onError = () => {},
} = {}) {
  let state = 'idle'; // 'idle' | 'requesting' | 'recording' | 'paused' | 'stopped'
  let stream = null;
  let recorder = null;
  let chunks = [];
  let mimeType = '';
  let accMs = 0;
  let segStart = 0;
  let tickTimer = 0;
  let analyserCtx = null;
  let analyserRaf = 0;
  let stopPromise = null;
  let cancelled = false;

  const elapsedSec = (now = Date.now()) => {
    const ms = accMs + (state === 'recording' && segStart ? Math.max(0, now - segStart) : 0);
    return Math.min(maxSeconds, Math.round(ms / 1000));
  };

  const setState = (next) => {
    state = next;
    try { onState(next, elapsedSec()); } catch { /* ignore */ }
  };

  function cleanupStreams() {
    clearInterval(tickTimer); tickTimer = 0;
    cancelAnimationFrame(analyserRaf); analyserRaf = 0;
    if (analyserCtx) {
      try { analyserCtx.close(); } catch { /* ignore */ }
      analyserCtx = null;
    }
    if (stream) {
      for (const tr of stream.getTracks()) {
        try { tr.onended = null; tr.stop(); } catch { /* ignore */ }
      }
      stream = null;
    }
    try { onLevel(0); } catch { /* ignore */ }
  }

  function startLevelMeter(s) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      analyserCtx = new AC();
      const src = analyserCtx.createMediaStreamSource(s);
      const analyser = analyserCtx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const loop = () => {
        if (state !== 'recording') { onLevel(0); return; }
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        try { onLevel(Math.min(1, peak * 2.4)); } catch { /* ignore */ }
        analyserRaf = requestAnimationFrame(loop);
      };
      analyserRaf = requestAnimationFrame(loop);
    } catch { /* meter is optional enhancement only */ }
  }

  function startTicking() {
    clearInterval(tickTimer);
    tickTimer = setInterval(() => {
      if (state !== 'recording') return;
      const sec = elapsedSec();
      try { onTick(sec, maxSeconds); } catch { /* ignore */ }
      if (sec >= maxSeconds) {
        api.stop().then((result) => {
          if (result && !cancelled) {
            try { onAutoStop(result); } catch { /* ignore */ }
          }
        });
      }
    }, 250);
  }

  const api = {
    get state() { return state; },
    get canPause() { return Boolean(recorder && typeof recorder.pause === 'function'); },
    elapsed: () => elapsedSec(),

    async start() {
      if (!voiceSupported()) {
        const msg = 'Voice recording isn’t supported in this browser. You can write your reflection instead.';
        onError(msg);
        return false;
      }
      if (state === 'recording' || state === 'paused' || state === 'requesting') return false;
      cancelled = false;
      chunks = [];
      accMs = 0;
      segStart = 0;
      setState('requesting');

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      } catch (err) {
        cleanupStreams();
        setState('idle');
        onError(friendlyMicError(err));
        return false;
      }

      if (cancelled) {
        cleanupStreams();
        setState('idle');
        return false;
      }

      mimeType = pickMimeType();
      try {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        mimeType = recorder.mimeType || mimeType || 'audio/webm';
      } catch {
        try {
          recorder = new MediaRecorder(stream);
          mimeType = recorder.mimeType || 'audio/webm';
        } catch (err) {
          cleanupStreams();
          setState('idle');
          onError(friendlyMicError(err));
          return false;
        }
      }

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      // If the phone interrupts the mic (call/sleep/device switch), save what was captured so far.
      for (const tr of stream.getTracks()) {
        tr.onended = () => {
          if (state === 'recording' || state === 'paused') {
            api.stop().then((res) => {
              if (res && !cancelled) onAutoStop({ ...res, interrupted: true });
            });
          }
        };
      }

      try {
        recorder.start(500);
      } catch (err) {
        cleanupStreams();
        setState('idle');
        onError(friendlyMicError(err));
        return false;
      }

      segStart = Date.now();
      setState('recording');
      startTicking();
      startLevelMeter(stream);
      return true;
    },

    pause() {
      if (state !== 'recording' || !recorder || typeof recorder.pause !== 'function') return false;
      try {
        recorder.pause();
        accMs += Math.max(0, Date.now() - segStart);
        segStart = 0;
        clearInterval(tickTimer); tickTimer = 0;
        cancelAnimationFrame(analyserRaf); analyserRaf = 0;
        try { onLevel(0); } catch { /* ignore */ }
        setState('paused');
        return true;
      } catch {
        return false;
      }
    },

    resume() {
      if (state !== 'paused' || !recorder || typeof recorder.resume !== 'function') return false;
      try {
        recorder.resume();
        segStart = Date.now();
        setState('recording');
        startTicking();
        if (stream) startLevelMeter(stream);
        return true;
      } catch {
        return false;
      }
    },

    stop() {
      if (stopPromise) return stopPromise;
      if (!recorder || (state !== 'recording' && state !== 'paused')) {
        cleanupStreams();
        return Promise.resolve(null);
      }
      if (state === 'recording' && segStart) {
        accMs += Math.max(0, Date.now() - segStart);
        segStart = 0;
      }
      const durationSec = Math.max(1, Math.min(maxSeconds, Math.round(accMs / 1000)));
      const recRef = recorder;

      stopPromise = new Promise((resolve) => {
        const finalize = () => {
          cleanupStreams();
          recorder = null;
          stopPromise = null;
          if (cancelled || !chunks.length) {
            setState('idle');
            resolve(null);
            return;
          }
          const finalType = mimeType || chunks[0]?.type || 'audio/webm';
          const blob = new Blob(chunks, { type: finalType });
          setState('stopped');
          resolve({ blob, mimeType: finalType, durationSec });
        };

        recRef.onstop = finalize;
        recRef.onerror = finalize;
        try {
          if (recRef.state !== 'inactive') recRef.stop();
          else finalize();
        } catch {
          finalize();
        }
      });
      return stopPromise;
    },

    cancel() {
      cancelled = true;
      chunks = [];
      if (recorder && recorder.state !== 'inactive') {
        try { recorder.onstop = null; recorder.onerror = null; recorder.stop(); } catch { /* ignore */ }
      }
      recorder = null;
      stopPromise = null;
      cleanupStreams();
      setState('idle');
    },

    dispose() {
      this.cancel();
    },
  };
  return api;
}

/* ---------- Shared audio playback registry (single player at a time, zero leaked Object URLs) ---------- */
let activeAudioEl = null;
let activeAudioCleanup = null;

export function stopAllVoicePlayback() {
  if (activeAudioEl) {
    try { activeAudioEl.pause(); } catch { /* ignore */ }
    activeAudioEl = null;
  }
  if (activeAudioCleanup) {
    try { activeAudioCleanup(); } catch { /* ignore */ }
    activeAudioCleanup = null;
  }
}

/** Bind play/pause + scrub controls inside `wrap` for a Blob or lazy `loadBlob()`. Returns a cleanup fn. */
export function bindAudioPlayer(wrap, { blob = null, loadBlob = null, durationSec = 0, onMissing = () => {} } = {}) {
  if (!wrap) return () => {};
  const btn = wrap.querySelector('[data-vp-toggle]');
  const range = wrap.querySelector('[data-vp-seek]');
  const timeEl = wrap.querySelector('[data-vp-time]');
  let audio = null;
  let url = null;
  let disposed = false;
  let total = Math.max(0, Number(durationSec) || 0);

  const fmt = (sec) => {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  };

  const setBtnState = (playing) => {
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(playing));
    btn.setAttribute('aria-label', playing ? 'Pause voice reflection' : 'Play voice reflection');
    btn.dataset.playing = playing ? '1' : '';
  };

  const updateReadout = () => {
    const cur = audio ? audio.currentTime || 0 : 0;
    const dur = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : total;
    if (range) {
      const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
      range.value = String(Math.round(pct * 10));
      range.style.setProperty('--fill', pct.toFixed(1) + '%');
    }
    if (timeEl) timeEl.textContent = `${fmt(cur)} / ${fmt(dur)}`;
  };
  updateReadout();

  async function ensureAudio() {
    if (audio) return audio;
    const b = blob || (loadBlob ? await loadBlob() : null);
    if (disposed) return null;
    if (!b) {
      onMissing();
      return null;
    }
    url = URL.createObjectURL(b);
    audio = new Audio(url);
    audio.preload = 'metadata';
    audio.addEventListener('loadedmetadata', updateReadout);
    audio.addEventListener('timeupdate', updateReadout);
    audio.addEventListener('ended', () => {
      setBtnState(false);
      updateReadout();
      if (activeAudioEl === audio) activeAudioEl = null;
    });
    audio.addEventListener('pause', () => {
      setBtnState(false);
      if (activeAudioEl === audio) activeAudioEl = null;
    });
    return audio;
  }

  const onClick = async () => {
    const a = await ensureAudio();
    if (!a || disposed) return;
    if (!a.paused) {
      a.pause();
      return;
    }
    if (activeAudioEl && activeAudioEl !== a) {
      try { activeAudioEl.pause(); } catch { /* ignore */ }
    }
    activeAudioEl = a;
    activeAudioCleanup = () => setBtnState(false);
    try {
      await a.play();
      setBtnState(true);
    } catch {
      setBtnState(false);
    }
  };

  const onSeek = async () => {
    if (!range) return;
    const a = await ensureAudio();
    if (!a || disposed) return;
    const dur = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : total;
    if (dur > 0) {
      a.currentTime = (Number(range.value) / 1000) * dur;
      updateReadout();
    }
  };

  btn?.addEventListener('click', onClick);
  range?.addEventListener('input', onSeek);

  return () => {
    disposed = true;
    btn?.removeEventListener('click', onClick);
    range?.removeEventListener('input', onSeek);
    if (audio) {
      if (activeAudioEl === audio) activeAudioEl = null;
      try { audio.pause(); audio.src = ''; } catch { /* ignore */ }
      audio = null;
    }
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  };
}
