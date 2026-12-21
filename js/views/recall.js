/* Recall & learning — no AI. Your own words (written or voice) after reading,
   and your own questions to test yourself later. Spaced schedule: boxes 1–5 (1, 3, 7, 14, 30 days). */

import { html, raw, $, setHTML, dayKey, addDays, fmtDur, fmtClock, plural, downloadBlob } from '../util.js';
import { icon } from '../icons.js';
import { getSettings } from '../settings.js';
import * as store from '../store.js';
import * as ai from '../ai.js';
import * as chimes from '../chimes.js';
import { openSheet, toast, undoToast, bindAutoGrow } from '../ui.js';
import { bookOptions, voicePlayerHTML } from '../widgets.js';
import { StudyTracker, pageRanges } from '../study.js';
import { MAX_VOICE_SECONDS, voiceSupported, createVoiceRecorder, bindAudioPlayer, audioExtForMime } from '../voice.js';
import { renderUnderstandResultHTML, aiErrorHTML } from './ai-studio.js';

export const INTERVALS = [0, 1, 3, 7, 14, 30];
export const MIN_RECALL_SECONDS = 60;

export const dueCards = (today = dayKey()) => store.list('cards').filter((c) => !c.dueOn || c.dueOn <= today).sort((a, b) => (a.dueOn || '').localeCompare(b.dueOn || ''));

function hasOverlappingRecall(st, recalls, voiceNotes, sessions) {
  if (recalls.some((r) => r.studySessionId === st.id)) return true;
  if (voiceNotes.some((v) => v.studySessionId === st.id)) return true;
  const stStart = st.startedAt || 0;
  const stEnd = Math.max(stStart, st.endedAt || st.lastActiveAt || stStart);
  for (const s of sessions) {
    if (!s || (s.bookId ?? null) !== (st.bookId ?? null)) continue;
    const sStart = s.startedAt || 0;
    const sEnd = Math.max(sStart, s.endedAt || sStart);
    if (sEnd <= stStart || sStart >= stEnd) continue;
    if (s.recallId || s.voiceId || s.recallSkipped) return true;
  }
  return false;
}

export function awaitingRecall(now = Date.now()) {
  const cutoff = now - 14 * 86400000;
  const sessions = store.list('sessions');
  const studySessions = store.list('studySessions');
  const recalls = store.list('recalls');
  const voiceNotes = store.list('voiceNotes');
  const out = [];

  for (const s of sessions) {
    if (!s || (s.seconds || 0) < MIN_RECALL_SECONDS) continue;
    if (s.recallId || s.voiceId || s.recallSkipped) continue;
    if ((s.endedAt || 0) < cutoff) continue;
    out.push({ id: s.id, kind: 'timer', bookId: s.bookId || null, seconds: s.seconds || 0, endedAt: s.endedAt || s.createdAt || 0, pages: [] });
  }

  for (const st of studySessions) {
    if (!st || st.status !== 'completed') continue;
    if (Math.round(st.activeSeconds || 0) < MIN_RECALL_SECONDS) continue;
    if (st.recallId || st.voiceId || st.recallSkipped) continue;
    const pages = StudyTracker.countedPages(st);
    if (!pages.length) continue;
    const endedAt = st.endedAt || st.startedAt || 0;
    if (endedAt < cutoff) continue;
    if (hasOverlappingRecall(st, recalls, voiceNotes, sessions)) continue;
    out.push({ id: st.id, kind: 'study', bookId: st.bookId || null, seconds: Math.round(st.activeSeconds || 0), endedAt, pages });
  }

  return out.sort((a, b) => b.endedAt - a.endedAt);
}

/* ---------- after a timed session ---------- */
export function openSessionEnd(session) {
  if (!session) return;
  const book = session.bookId ? store.bookById(session.bookId) : null;
  const mins = Math.max(1, Math.round(session.seconds / 60));
  if (session.seconds < MIN_RECALL_SECONDS) { toast(`Session saved · ${fmtDur(session.seconds)}`); return; }
  openRecallForm({ bookId: session.bookId, sessionId: session.id, intro: { mins, book, completed: session.completed } });
}

/* ---------- after a finished PDF study session ---------- */
export function openStudySessionEnd(rec) {
  if (!rec || rec.status !== 'completed') return;
  const sec = Math.round(rec.activeSeconds || 0);
  const pages = StudyTracker.countedPages(rec);
  if (sec < MIN_RECALL_SECONDS || !pages.length) return;
  if (rec.recallId || rec.voiceId || rec.recallSkipped) return;
  if (hasOverlappingRecall(rec, store.list('recalls'), store.list('voiceNotes'), store.list('sessions'))) return;

  const book = rec.bookId ? store.bookById(rec.bookId) : null;
  const mins = Math.max(1, Math.round(sec / 60));
  openRecallForm({
    bookId: rec.bookId,
    studySessionId: rec.id,
    intro: { mins, book, completed: true, pages },
  });
}

/* ---------- recall form (written + voice reflection + optional question) ---------- */
export function openRecallForm({ bookId = null, sessionId = null, studySessionId = null, recall = null, voiceNote = null, intro = null } = {}) {
  const existingRecall = recall || (voiceNote?.recallId ? store.S.recalls.get(voiceNote.recallId) : null);
  const existingVoice = voiceNote || (existingRecall?.voiceId ? store.S.voiceNotes.get(existingRecall.voiceId) : null);
  const isEdit = Boolean(existingRecall || existingVoice);
  const effectiveBookId = bookId ?? existingRecall?.bookId ?? existingVoice?.bookId ?? null;
  const effectiveSessionId = sessionId ?? existingRecall?.sessionId ?? existingVoice?.sessionId ?? null;
  const effectiveStudyId = studySessionId ?? existingRecall?.studySessionId ?? existingVoice?.studySessionId ?? null;

  const draftKey = existingRecall
    ? 'recall:' + existingRecall.id
    : existingVoice
      ? 'recall:v:' + existingVoice.id
      : sessionId
        ? 'recall:s:' + sessionId
        : studySessionId
          ? 'recall:st:' + studySessionId
          : 'recall:new:' + (effectiveBookId || '');
  const draft = !isEdit ? store.loadDraft(draftKey) : null;
  const books = store.activeBooks();
  const understood = existingRecall ? !!existingRecall.understood : draft ? !!draft.understood : false;
  const initTitle = existingVoice?.title || existingRecall?.title || (draft ? draft.title || '' : '');
  let saved = false;

  // Voice recording UI state for this sheet
  let pendingVoice = null; // { blob, mimeType, durationSec }
  let removedExistingVoice = false;
  let recorderError = '';
  let quotaError = false;
  let audioLevel = 0;
  let playerCleanup = null;
  let ucBusy = false;
  let ucResult = null;
  let ucError = null;
  let ucCardSaved = false;

  const sheet = openSheet({
    title: intro ? 'Session complete' : isEdit ? 'Edit recall' : 'What do you remember?',
    tall: true,
    body: html`<form id="rf" class="stack" novalidate>
      ${intro ? html`<div class="recall-intro"><p class="serif" style="font-size:var(--t-lead)">${intro.completed ? 'You read for' : 'Session saved:'} <strong>${plural(intro.mins, 'minute')}</strong>${intro.book ? html` in <em>${intro.book.title}</em>` : ''}${intro.pages && intro.pages.length ? html` <span class="muted">(p. ${pageRanges(intro.pages)})</span>` : ''}.</p>
        <p class="muted small mt-1">Before the details fade, write or speak in your own words. Either one is plenty.</p></div>` : ''}
      ${!effectiveBookId && !effectiveSessionId && !effectiveStudyId ? html`<label class="field"><span class="field__label">Book</span><select class="select" name="book">${bookOptions(books, null, { none: 'No particular book' })}</select></label>` : ''}
      <label class="field"><span class="field__label">Title (optional)</span>
        <input class="input" name="title" maxlength="120" value="${initTitle}" placeholder="e.g. Chapter 3 — why attention drifts"></label>
      <label class="field"><span class="field__label">What stayed with you? (optional if you record audio)</span>
        <textarea class="textarea textarea--serif" name="text" rows="4" placeholder="The main idea, a detail that surprised you, how it connects to something you know…" ${!voiceNote ? 'autofocus' : ''}>${existingRecall ? (existingRecall.text || '') : draft ? (draft.text || '') : ''}</textarea></label>

      <div class="field">
        <span class="field__label">Voice reflection</span>
        <div id="vr-box" class="voice-box"></div>
      </div>

      <div class="field">
        <div class="row row--between" style="gap:10px;flex-wrap:wrap">
          <span class="small muted">Want feedback on your summary?</span>
          <button type="button" class="btn btn--secondary btn--sm" data-uc-run>${raw(icon('sparkles', 15))}Check understanding</button>
        </div>
        <div id="uc-box"></div>
      </div>

      <label class="switch-row"><span class="switch-row__text"><strong>I understood this section</strong><small>Be honest with yourself. It helps you decide what to revisit.</small></span>
        <span class="switch"><input type="checkbox" name="understood" ${understood ? 'checked' : ''}><span class="switch__track"></span></span></label>
      ${!isEdit ? html`<details ${draft && (draft.q || draft.a) ? 'open' : ''}><summary class="small">Add a question to test yourself later</summary>
        <div class="stack mt-3"><label class="field"><span class="field__label">Question</span><input class="input" name="q" maxlength="300" value="${draft ? draft.q || '' : ''}" placeholder="e.g. What are the three parts of…?"></label>
        <label class="field"><span class="field__label">Answer</span><textarea class="textarea" name="a" rows="2" placeholder="Your answer, in your words">${draft ? draft.a || '' : ''}</textarea></label></div></details>` : ''}
      <div id="rf-err" class="notice notice--error" role="alert" hidden></div>
    </form>`,
    footer: html`<button type="button" class="btn btn--secondary" data-skip>${intro ? 'Skip for now' : 'Cancel'}</button><button type="submit" form="rf" class="btn btn--primary">Save</button>`,
    onClose: () => {
      recorder.dispose();
      if (playerCleanup) { playerCleanup(); playerCleanup = null; }
      if (saved) return;
      const f = $('#rf', sheet.el);
      if (!f) return;
      const has = (f.text.value || '').trim() || (f.q && f.q.value.trim()) || pendingVoice;
      if (has && !isEdit) toast('Draft kept. It’ll be here when you come back.', { duration: 3000 });
    },
  });

  const form = $('#rf', sheet.el);
  const vrBox = $('#vr-box', sheet.el);
  const ucBox = $('#uc-box', sheet.el);
  const supported = voiceSupported();

  function renderUnderstand() {
    if (!ucBox) return;
    if (ucBusy) {
      setHTML(ucBox, html`<div class="working mt-2"><div class="spinner"></div><span class="small muted">Checking your recall…</span></div>`);
      return;
    }
    if (ucError) {
      setHTML(ucBox, html`<div class="mt-2">${aiErrorHTML(ucError)}</div>`);
      return;
    }
    if (ucResult) {
      setHTML(ucBox, renderUnderstandResultHTML(ucResult, { cardSaved: ucCardSaved }));
      return;
    }
    setHTML(ucBox, '');
  }

  const recorder = createVoiceRecorder({
    onState: () => renderVoice(),
    onTick: (sec) => {
      const t = $('[data-vr-clock]', vrBox);
      if (t) t.textContent = `${fmtClock(sec)} / ${fmtClock(MAX_VOICE_SECONDS)}`;
    },
    onLevel: (lvl) => {
      audioLevel = lvl;
      const barEl = $('[data-vr-meter]', vrBox);
      if (barEl) barEl.style.width = `${Math.max(6, Math.round(lvl * 100))}%`;
    },
    onAutoStop: (res) => {
      pendingVoice = res;
      recorderError = '';
      renderVoice();
      toast(res.interrupted ? 'Recording stopped because the microphone was interrupted.' : 'Reached the 3-minute voice reflection limit.');
    },
    onError: (msg) => {
      recorderError = msg;
      renderVoice();
    },
  });

  function renderVoice() {
    if (playerCleanup) { playerCleanup(); playerCleanup = null; }
    const st = recorder.state;

    if (!supported && !existingVoice) {
      setHTML(vrBox, html`<p class="small muted">Voice recording isn’t available in this browser. You can write your reflection above instead.</p>`);
      return;
    }

    if (st === 'requesting') {
      setHTML(vrBox, html`
        <div class="voice-rec">
          <div class="spinner" aria-hidden="true"></div>
          <span class="small grow">Starting microphone…</span>
          <button type="button" class="btn btn--secondary btn--sm" data-vr-cancel>Cancel</button>
        </div>`);
      return;
    }

    if (st === 'recording' || st === 'paused') {
      const sec = recorder.elapsed();
      const paused = st === 'paused';
      setHTML(vrBox, html`
        <div class="voice-rec">
          <span class="voice-dot ${paused ? 'is-paused' : ''}" aria-hidden="true"></span>
          <div class="grow">
            <div class="row row--between">
              <strong class="small">${paused ? 'Paused' : 'Recording'}</strong>
              <span class="num small" data-vr-clock>${fmtClock(sec)} / ${fmtClock(MAX_VOICE_SECONDS)}</span>
            </div>
            <div class="voice-meter mt-2" aria-hidden="true"><i data-vr-meter style="width:${paused ? 4 : Math.max(6, Math.round(audioLevel * 100))}%"></i></div>
          </div>
        </div>
        <div class="voice-actions mt-3">
          ${recorder.canPause ? html`<button type="button" class="btn btn--secondary btn--sm" data-vr-pause>${raw(icon(paused ? 'play' : 'pause', 15))}${paused ? 'Resume' : 'Pause'}</button>` : ''}
          <button type="button" class="btn btn--primary btn--sm" data-vr-stop>${raw(icon('stop', 15))}Stop</button>
          <button type="button" class="btn btn--quiet btn--sm" data-vr-cancel>Discard</button>
        </div>`);
      return;
    }

    if (pendingVoice) {
      setHTML(vrBox, html`
        <div class="row row--between" style="gap:8px">
          <span class="kicker">${raw(icon('mic', 13))} Recorded clip · ${fmtClock(pendingVoice.durationSec)}</span>
          <button type="button" class="textbtn textbtn--danger" data-vr-clear>Remove</button>
        </div>
        ${voicePlayerHTML({ id: 'draft', durationSec: pendingVoice.durationSec })}
        <div class="voice-actions mt-2">
          <button type="button" class="btn btn--secondary btn--sm" data-vr-start>${raw(icon('mic', 15))}Re-record</button>
          ${quotaError ? html`<button type="button" class="btn btn--secondary btn--sm" data-vr-download>${raw(icon('download', 15))}Download recording</button>` : ''}
        </div>`);
      const wrap = $('.voice-player', vrBox);
      if (wrap) playerCleanup = bindAudioPlayer(wrap, { blob: pendingVoice.blob, durationSec: pendingVoice.durationSec });
      return;
    }

    if (existingVoice && !removedExistingVoice) {
      setHTML(vrBox, html`
        <div class="row row--between" style="gap:8px">
          <span class="kicker">${raw(icon('mic', 13))} Saved voice note · ${fmtClock(existingVoice.durationSec || 0)}</span>
          <button type="button" class="textbtn textbtn--danger" data-vr-rm-existing>Remove audio</button>
        </div>
        ${voicePlayerHTML(existingVoice)}
        ${supported ? html`<div class="voice-actions mt-2"><button type="button" class="btn btn--secondary btn--sm" data-vr-start>${raw(icon('mic', 15))}Replace recording</button></div>` : ''}`);
      const wrap = $('.voice-player', vrBox);
      if (wrap && !existingVoice.audioMissing) {
        playerCleanup = bindAudioPlayer(wrap, {
          loadBlob: () => store.getAudioBlob(existingVoice.id),
          durationSec: existingVoice.durationSec || 0,
        });
      }
      return;
    }

    setHTML(vrBox, html`
      ${recorderError ? html`<div class="notice notice--error mb-3">${raw(icon('alert', 16))}<span>${recorderError}</span></div>` : ''}
      <div class="row row--between" style="gap:10px;flex-wrap:wrap">
        <span class="small muted">Speak what you learned in your own voice (up to 3 min). Saved privately on this device.</span>
        <button type="button" class="btn btn--secondary btn--sm" data-vr-start>${raw(icon('mic', 16))}Record voice note</button>
      </div>`);
  }

  renderVoice();

  sheet.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-uc-run]')) {
      const summaryText = (form.text.value || '').trim();
      if (summaryText.length < 10) {
        toast('Write a sentence or two about what you remember first.');
        form.text.focus();
        return;
      }
      const bid = effectiveBookId || (form.book ? form.book.value || null : null);
      const bk = bid ? store.bookById(bid) : null;
      const pagesLabel = intro?.pages?.length ? `p. ${pageRanges(intro.pages)}` : '';
      ucBusy = true; ucError = null; ucCardSaved = false;
      renderUnderstand();
      try {
        ucResult = await ai.understandCheck({
          bookTitle: bk?.title || '',
          author: bk?.author || '',
          pages: pagesLabel,
          userSummary: summaryText,
        });
      } catch (err) {
        ucError = err;
      } finally {
        ucBusy = false;
        renderUnderstand();
      }
      return;
    }
    if (e.target.closest('[data-uc-save-card]') && ucResult?.suggestedCard && !ucCardSaved) {
      const bid = effectiveBookId || (form.book ? form.book.value || null : null);
      const ok = await store.upsert('cards', {
        bookId: bid,
        q: ucResult.suggestedCard.q,
        a: ucResult.suggestedCard.a,
        box: 1,
        dueOn: addDays(dayKey(), 1),
        lastReviewedAt: null,
        reviews: 0,
      });
      if (ok) {
        ucCardSaved = true;
        if (getSettings().reminders?.soundEnabled !== false) chimes.playSuccessChime();
        toast('Suggested question added to Review.');
        renderUnderstand();
      }
    }
  });

  vrBox.addEventListener('click', async (e) => {
    if (e.target.closest('[data-vr-start]')) {
      recorderError = ''; quotaError = false;
      await recorder.start();
      return;
    }
    if (e.target.closest('[data-vr-pause]')) {
      if (recorder.state === 'recording') recorder.pause();
      else if (recorder.state === 'paused') recorder.resume();
      renderVoice();
      return;
    }
    if (e.target.closest('[data-vr-stop]')) {
      const res = await recorder.stop();
      if (res) { pendingVoice = res; quotaError = false; }
      renderVoice();
      return;
    }
    if (e.target.closest('[data-vr-cancel]')) {
      recorder.cancel();
      renderVoice();
      return;
    }
    if (e.target.closest('[data-vr-clear]')) {
      pendingVoice = null; quotaError = false;
      renderVoice();
      return;
    }
    if (e.target.closest('[data-vr-rm-existing]')) {
      removedExistingVoice = true;
      renderVoice();
      return;
    }
    if (e.target.closest('[data-vr-download]') && pendingVoice) {
      downloadBlob(pendingVoice.blob, `booknest-voice-${dayKey()}.${audioExtForMime(pendingVoice.mimeType)}`);
    }
  });

  const persistDraft = () => {
    if (isEdit) return;
    store.saveDraft(draftKey, {
      title: form.title.value,
      text: form.text.value,
      understood: form.understood.checked,
      q: form.q ? form.q.value : '',
      a: form.a ? form.a.value : '',
    });
  };
  form.addEventListener('input', persistDraft);
  form.addEventListener('change', persistDraft);
  bindAutoGrow(form.text);

  sheet.foot.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-skip]')) return;
    if (intro) {
      if (effectiveSessionId) await store.updateSession(effectiveSessionId, { recallSkipped: true });
      if (effectiveStudyId) await store.updateStudySession(effectiveStudyId, { recallSkipped: true });
    }
    sheet.close();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#rf-err', sheet.el);
    err.hidden = true;

    if (recorder.state === 'recording' || recorder.state === 'paused') {
      const res = await recorder.stop();
      if (res) pendingVoice = res;
      renderVoice();
    }

    const title = form.title.value.trim();
    const text = form.text.value.trim();
    const q = form.q ? form.q.value.trim() : '';
    const a = form.a ? form.a.value.trim() : '';
    const keepExistingVoice = Boolean(existingVoice && !removedExistingVoice && !pendingVoice);
    const hasAudio = Boolean(pendingVoice || keepExistingVoice);

    if (!text && !q && !hasAudio) {
      err.textContent = 'Write a line, record a voice reflection, or skip for now.';
      err.hidden = false;
      form.text.focus();
      return;
    }
    if (q && !a) {
      err.textContent = 'A question needs an answer, so you can check yourself later.';
      err.hidden = false;
      form.a.focus();
      return;
    }

    const bid = effectiveBookId || (form.book ? form.book.value || null : null);
    let savedRecall = null;
    let savedVoice = null;
    let ok = true;

    // 1. Persist new voice clip first so QuotaExceeded never leaves an orphaned recall pointer
    if (pendingVoice) {
      try {
        savedVoice = await store.saveVoiceReflection({
          bookId: bid,
          sessionId: effectiveSessionId,
          studySessionId: effectiveStudyId,
          recallId: existingRecall ? existingRecall.id : null,
          title,
          durationSec: pendingVoice.durationSec,
          mimeType: pendingVoice.mimeType,
          blob: pendingVoice.blob,
        });
      } catch (saveErr) {
        quotaError = true;
        renderVoice();
        err.textContent = saveErr?.code === 'quota' || saveErr?.name === 'QuotaExceededError'
          ? 'Device storage is full, so this audio couldn’t be saved here. Use “Download recording” above so you don’t lose it.'
          : 'Could not save the voice recording. Your clip is still intact above — try again or download it.';
        err.hidden = false;
        return;
      }
      if (existingVoice) {
        await store.deleteVoiceReflection(existingVoice.id);
      }
    } else if (removedExistingVoice && existingVoice) {
      await store.deleteVoiceReflection(existingVoice.id);
    }

    // 2. Save written recall (if text present or editing an existing recall with remaining text)
    if (text) {
      const nextVoiceId = savedVoice ? savedVoice.id : (keepExistingVoice ? existingVoice.id : null);
      savedRecall = await store.upsert('recalls', {
        ...(existingRecall || {}),
        bookId: bid,
        sessionId: effectiveSessionId,
        studySessionId: effectiveStudyId,
        title,
        text,
        understood: form.understood.checked,
        voiceId: nextVoiceId,
      });
      ok = !!savedRecall;
      if (savedRecall && savedVoice && savedVoice.recallId !== savedRecall.id) {
        savedVoice = (await store.updateVoiceNote(savedVoice.id, { recallId: savedRecall.id })) || savedVoice;
      }
    } else if (existingRecall && !text && !hasAudio) {
      // Nothing changed / handled above
    }

    // 3. Update existing voice metadata if kept without re-recording
    if (keepExistingVoice && existingVoice) {
      const nextRecallId = savedRecall ? savedRecall.id : existingVoice.recallId || null;
      if (existingVoice.title !== title || existingVoice.bookId !== bid || existingVoice.recallId !== nextRecallId) {
        await store.updateVoiceNote(existingVoice.id, { title, bookId: bid, recallId: nextRecallId });
      }
      savedVoice = store.S.voiceNotes.get(existingVoice.id) || existingVoice;
    }

    // 4. Link session / studySession so awaitingRecall stays accurate
    if (ok && effectiveSessionId && (savedRecall || savedVoice)) {
      await store.updateSession(effectiveSessionId, {
        ...(savedRecall ? { recallId: savedRecall.id } : {}),
        ...(savedVoice ? { voiceId: savedVoice.id } : {}),
      });
    }
    if (ok && effectiveStudyId && (savedRecall || savedVoice)) {
      await store.updateStudySession(effectiveStudyId, {
        ...(savedRecall ? { recallId: savedRecall.id } : {}),
        ...(savedVoice ? { voiceId: savedVoice.id } : {}),
      });
    }

    // 5. Save optional flashcard
    if (ok && q) {
      ok = !!(await store.upsert('cards', {
        bookId: bid, q, a, box: 1, dueOn: addDays(dayKey(), 1), lastReviewedAt: null, reviews: 0,
      }));
    }

    if (!ok) {
      err.textContent = 'Couldn’t save just now. Your draft is kept on this device.';
      err.hidden = false;
      return;
    }
    saved = true;
    store.clearDraft(draftKey);
    if (getSettings().reminders?.soundEnabled !== false) chimes.playSuccessChime();
    sheet.close();
    toast('Saved.');
  });
}

/* ---------- card editor ---------- */
export function openCardForm({ bookId = null, card = null } = {}) {
  const books = store.activeBooks();
  const sheet = openSheet({
    title: card ? 'Edit question' : 'New question', tall: true,
    body: html`<form id="cf" class="stack" novalidate>
      <label class="field"><span class="field__label">Book</span><select class="select" name="book">${bookOptions(books, card ? card.bookId : bookId, { none: 'No particular book' })}</select></label>
      <label class="field"><span class="field__label">Question</span><textarea class="textarea" name="q" rows="2" maxlength="400" autofocus>${card ? card.q : ''}</textarea></label>
      <label class="field"><span class="field__label">Answer</span><textarea class="textarea textarea--serif" name="a" rows="3">${card ? card.a : ''}</textarea></label>
      <div id="cf-err" class="notice notice--error" role="alert" hidden>Both a question and an answer are needed.</div>
    </form>`,
    footer: html`${card ? html`<button type="button" class="btn btn--quiet" data-del style="color:var(--danger)">Delete</button>` : ''}<button type="submit" form="cf" class="btn btn--primary">Save</button>`,
  });
  const f = $('#cf', sheet.el);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.q.value.trim() || !f.a.value.trim()) { $('#cf-err', sheet.el).hidden = false; return; }
    const r = await store.upsert('cards', { box: 1, dueOn: addDays(dayKey(), 1), reviews: 0, ...(card || {}), bookId: f.book.value || null, q: f.q.value.trim(), a: f.a.value.trim() });
    if (r) { sheet.close(); toast('Saved.'); }
  });
  sheet.foot.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-del]')) return;
    const copy = card; sheet.close(); await store.remove('cards', card.id); undoToast('Question deleted.', () => store.upsert('cards', copy));
  });
}

/* ---------- review ---------- */
export function openReview({ focusCardId = null } = {}) {
  let queue = dueCards();
  if (focusCardId) {
    const idx = queue.findIndex((c) => c.id === focusCardId);
    if (idx > 0) queue = [queue[idx], ...queue.slice(0, idx), ...queue.slice(idx + 1)];
    else if (idx < 0) {
      const target = store.S.cards.get(focusCardId);
      if (target) queue = [target, ...queue];
    }
  }
  if (!queue.length) { toast('Nothing is due. Check back tomorrow.'); return; }
  let i = 0, shown = false, right = 0;
  const sheet = openSheet({ title: 'Review', tall: true, body: html`<div id="rv"></div>` });
  const host = $('#rv', sheet.el);

  function draw() {
    if (i >= queue.length) {
      setHTML(host, html`<div class="empty"><h3>Review complete</h3><p>${right} of ${queue.length} remembered. Cards you missed come back tomorrow.</p><button type="button" class="btn btn--primary" data-close>Done</button></div>`);
      return;
    }
    const c = queue[i]; const b = c.bookId ? store.bookById(c.bookId) : null;
    setHTML(host, html`<p class="kicker">${i + 1} of ${queue.length}${b ? ' · ' + b.title : ''}</p>
      <div class="flash"><p class="serif flash__q">${c.q}</p>
      ${shown ? html`<hr class="rule"><p class="serif flash__a">${c.a}</p>` : ''}</div>
      ${shown ? html`<div class="row mt-5" style="gap:12px"><button type="button" class="btn btn--secondary grow" data-grade="0">Not yet</button><button type="button" class="btn btn--primary grow" data-grade="1">I remembered</button></div>`
        : html`<button type="button" class="btn btn--primary btn--block mt-5" data-show>Show answer</button>`}`);
  }
  draw();
  sheet.el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) { sheet.close(); return; }
    if (e.target.closest('[data-show]')) { shown = true; draw(); return; }
    const g = e.target.closest('[data-grade]'); if (!g) return;
    const c = queue[i]; const ok = g.dataset.grade === '1';
    const box = ok ? Math.min(5, (c.box || 1) + 1) : 1;
    await store.upsert('cards', { ...c, box, dueOn: addDays(dayKey(), ok ? INTERVALS[box] : 1), lastReviewedAt: Date.now(), reviews: (c.reviews || 0) + 1 });
    if (ok) right++;
    i++; shown = false; draw();
  });
}
