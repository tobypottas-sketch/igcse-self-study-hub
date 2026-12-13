// Ordered, idempotent, recoverable persistence of vocabulary attempts.
//
// The server stays authoritative for marking, evidence, mastery and pathway progression. This module
// only decides *when and how often* the client asks the server to record an answer:
//   - every answer gets ONE attemptId, assigned when it is first enqueued and re-sent unchanged on every
//     retry, so the server's idempotency (`duplicate:true` with the persisted state) makes retrying safe
//     even if the first request actually committed and only its response was lost;
//   - attempts are submitted strictly in answer order; a failed head attempt keeps its place and later
//     answers wait behind it;
//   - transient failures are retried a bounded number of times automatically; if they persist the queue
//     is "blocked" (never discarded) and `retry()` resumes from the same head attempt;
//   - the client never advances progression itself: `apply` is only called with a server result.

const DEFAULT_AUTO_RETRIES = 2;
const DEFAULT_BACKOFF_MS = 400;

function defaultWait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function defaultNewId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `attempt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// One record per attempt: concurrent tabs never overwrite another tab's pending record.
// No tokens, names or profile data; retain the minimum wire payload until acknowledged.
export function createAttemptJournal(userId, getStorage = () => globalThis.localStorage) {
  if (typeof userId !== 'string' || !userId) throw new Error('A verified account is required to recover progress.');
  const prefix = 'vocab.attempt.v1.' + encodeURIComponent(userId) + '.';
  const key = id => prefix + id;
  const storage = () => {
    const value = getStorage();
    if (!value) throw new Error('Device storage is unavailable. Enable storage before checking answers.');
    return value;
  };
  return {
    write(entry) {
      const record = {...entry, version:1, owner:userId};
      const store = storage();
      const value = JSON.stringify(record);
      const previous=store.getItem(key(entry.attemptId));
      if (previous !== null) {
        let saved;
        try { saved=JSON.parse(previous); } catch { throw new Error('Pending progress needs recovery. Please tell your teacher.'); }
        if (saved.owner !== userId || JSON.stringify(saved.payload) !== JSON.stringify(entry.payload)) throw new Error('Recover the original answer before changing it.');
        return;
      }
      store.setItem(key(entry.attemptId), value);
      if (store.getItem(key(entry.attemptId)) !== value) throw new Error('Device storage could not confirm your answer.');
    },
    read() {
      const store = storage(), entries = [];
      for (let i=0; i<store.length; i++) {
        const name=store.key(i);
        if (!name?.startsWith(prefix)) continue;
        const raw=store.getItem(name);
        if (raw === null) continue; // Another tab may have acknowledged it.
        let entry;
        try { entry=JSON.parse(raw); } catch { throw new Error('Pending progress needs recovery. Please tell your teacher.'); }
        if (entry?.version !== 1 || entry.owner !== userId || name !== key(entry.attemptId) ||
            typeof entry.attemptId !== 'string' || !entry.payload || typeof entry.payload.rawAnswer !== 'string' ||
            !entry.payload.rawAnswer.trim() || entry.payload.rawAnswer.length > 500 || !Number.isFinite(entry.createdAt))
          throw new Error('Pending progress needs recovery. Please tell your teacher.');
        entries.push(entry);
      }
      return entries.sort((a,b)=>a.createdAt-b.createdAt || a.attemptId.localeCompare(b.attemptId));
    },
    remove(attemptId) { storage().removeItem(key(attemptId)); }
  };
}

export function createAttemptPersistence({
  submit,
  apply = () => {},
  onBlocked = () => {},
  onRecovered = () => {},
  onMismatch = () => {},
  autoRetries = DEFAULT_AUTO_RETRIES,
  backoffMs = DEFAULT_BACKOFF_MS,
  wait = defaultWait,
  newId = defaultNewId,
  journal = null
} = {}) {
  if (typeof submit !== 'function') throw new TypeError('createAttemptPersistence requires a submit function.');
  let queue = [];
  let blocked = false;
  let draining = null;
  let generation = 0;
  let journalError = false;
  function restore() {
    if (!journal) return;
    try {
      const known = new Set(queue.map(entry=>entry.attemptId));
      for (const entry of journal.read()) if (!known.has(entry.attemptId)) queue.push(entry);
      journalError = false;
    } catch (error) { journalError = true; blocked = true; onBlocked(error); }
  }
  restore();

  async function submitWithRetries(entry) {
    let lastError = null;
    for (let attempt = 0; attempt <= autoRetries; attempt += 1) {
      if (attempt > 0) await wait(backoffMs * attempt);
      try { return await submit({ ...entry.payload, attemptId:entry.attemptId }); }
      catch (error) { lastError = error instanceof Error ? error : new Error(String(error)); }
    }
    throw lastError;
  }

  async function drain() {
    const mine = generation;
    while (queue.length && generation === mine) {
      const entry = queue[0];
      let result;
      try { result = await submitWithRetries(entry); }
      catch (error) {
        if (generation !== mine) return;
        blocked = true;
        onBlocked(error);
        return;
      }
      if (generation !== mine) return;
      // The server has saved this attempt. Whatever it says about correctness is authoritative, so a
      // disagreement with the local mark is reported but must never trap the student.
      if (entry.localCorrect != null && result?.correct !== entry.localCorrect) onMismatch(entry, result);
      try {
        apply(entry, result);
        journal?.remove(entry.attemptId);
        queue.shift();
      } catch (error) {
        blocked = true; onBlocked(error); return;
      }
    }
  }

  function run() {
    if (blocked) return Promise.resolve();
    if (!draining) {
      const running = drain().finally(() => { if (draining === running) draining = null; });
      draining = running;
    }
    return draining;
  }

  return {
    get blocked() { return blocked; },
    get pending() { return queue.length; },
    // Adds one answer and (unless blocked) starts submitting. Resolves when the queue is drained or blocked.
    enqueue({ payload, localCorrect = null, context = null }) {
      if (journalError) throw new Error('Device storage is unavailable. Retry recovery before checking answers.');
      const entry = { attemptId:payload?.attemptId ?? newId(), payload, localCorrect, context, createdAt:Date.now() };
      journal?.write(entry); // Synchronous write-ahead; the caller must not advance if this throws.
      queue.push(entry);
      return run();
    },
    // Resolves once everything queued so far is saved or the queue is blocked. Never waits on state that
    // cannot arrive.
    async settled() {
      while (draining) await draining;
      return !blocked && queue.length === 0;
    },
    // Resume from the failed head attempt with its original attemptId. Resolves true when fully saved.
    async retry() {
      if (!draining) restore();
      if (journalError) return false;
      if (!queue.length) { const wasBlocked=blocked; blocked = false; if(wasBlocked) onRecovered(); return true; }
      const wasBlocked = blocked;
      blocked = false;
      await run();
      while (draining) await draining;
      if (!blocked && queue.length === 0) { if (wasBlocked) onRecovered(); return true; }
      return false;
    },
    // Unsaved attempts are never discarded by accident: reset() is a no-op (returns false) while anything is
    // queued, in flight or blocked. Only an explicit { force:true } (abandoning the whole session on purpose)
    // may drop them.
    reset({ force = false } = {}) {
      if (journal && (queue.length || blocked || draining)) return false;
      if (!force && (queue.length || blocked || draining)) return false;
      generation += 1; queue = []; blocked = false; draining = null;
      return true;
    }
  };
}

// Keep student-visible diagnostics bounded and free of raw backend/answer text.
export function progressRecoveryMessage(error) {
  const code=String(error?.code??'');const message=String(error?.message??'');
  if(code==='account_mismatch'||/original account|another account/i.test(message))return {reference:'VOC-SAVE-ACCOUNT',message:'Sign in to the original account to recover your work.'};
  if(/storage|quota|device|SecurityError/i.test(message))return {reference:'VOC-SAVE-STORAGE',message:'This device cannot safely store pending work. Allow site storage, then try saving again.'};
  if(/needs recovery|teacher support|1–500|answer must contain/i.test(message))return {reference:'VOC-SAVE-REVIEW',message:'This answer needs support. Your pending work has not been discarded. Tell your teacher and share the reference.'};
  return {reference:'VOC-SAVE-CONNECTION',message:'Your progress is awaiting server confirmation. Check your connection and try saving again.'};
}
