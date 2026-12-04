// A reporting visit shares in-flight reads and stores a bounded set of scoped snapshots.
export function createReportingCache({ maxEntries = 12, freshMs = 30000 } = {}) {
  const entries = new Map();
  return {
    clear() { entries.clear(); },
    invalidateSnapshots() {
      for (const [key,entry] of entries) {
        if(entry.pending)entry.snapshot=null;
        else entries.delete(key);
      }
    },
    get(key) { return entries.get(key)?.snapshot; },
    fresh(key) {
      const snapshot = this.get(key);
      return snapshot && Date.now() - snapshot.savedAt < freshMs;
    },
    load(key, fetch, onPartial) {
      let entry = entries.get(key);
      if (entry?.pending) {
        if (onPartial) {
          entry.listeners.add(onPartial);
          if (entry.partial) onPartial(entry.partial);
        }
        return entry.pending;
      }
      entry = { snapshot: entry?.snapshot, listeners: new Set(onPartial ? [onPartial] : []) };
      entries.delete(key);
      entries.set(key, entry);
      entry.pending = Promise.resolve().then(() => fetch(partial => {
        if (entries.get(key) !== entry) return false;
        entry.partial = partial;
        for (const notify of entry.listeners) notify(partial);
        return true;
      })).then(value => {
        if (entries.get(key) === entry && value) {
          entry.snapshot = { value, savedAt: Date.now() };
          for (const [oldKey, old] of entries) {
            if (entries.size <= maxEntries) break;
            if (!old.pending) entries.delete(oldKey);
          }
        }
        return value;
      }, error => {
        if (entries.get(key) === entry && !['57014','PGRST003','53300'].includes(error?.code)) entries.delete(key);
        throw error;
      }).finally(() => {
        entry.pending = null;
        entry.partial = null;
        entry.listeners.clear();
        if (!entry.snapshot && entries.get(key) === entry) entries.delete(key);
      });
      return entry.pending;
    }
  };
}
