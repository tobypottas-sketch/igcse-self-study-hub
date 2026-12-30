// This provider has no authentication, network client or production storage dependency.
export const STORAGE_KEY = 'igcse-hub:public-demo:v1';
export const STARTING_XP = 4200;
export const STARTER_REWARDS = ['avatar-classic-explorer', 'word-explorer'];
const MAX_XP = 1_000_000;

const fresh = () => ({
  version: 1,
  missions: {},
  mastery: {},
  owned: [...STARTER_REWARDS],
  equipped: { avatars: STARTER_REWARDS[0], titles: STARTER_REWARDS[1] },
  drafts: {},
  academy: {},
  results: {},
  battles: { played: 0, wins: 0, score: 0 },
  read: []
});

function record(value) {
  return value && Object.getPrototypeOf(value) === Object.prototype ? value : {};
}

export function createDemoStore(catalogue, storage) {
  const rewards = new Map(catalogue.map(item => [item.reward_id, item]));
  let memory = fresh();
  try { storage ??= globalThis.localStorage; } catch { /* unavailable */ }

  function normalize(raw) {
    if (raw?.version !== 1) return fresh();
    const owned = [...new Set(Array.isArray(raw.owned) ? raw.owned.filter(id => rewards.has(id)) : STARTER_REWARDS)];
    const equipped = Object.fromEntries(Object.entries(record(raw.equipped))
      .filter(([category, id]) => owned.includes(id) && rewards.get(id)?.category === category));
    const missions = Object.fromEntries(Object.entries(record(raw.missions))
      .filter(([id, value]) => /^\d{1,2}:[a-z_]+:[1-9]\d?:[a-z]+(?::(?:recovery|consolidate|fresh))?$/.test(id) && Number.isInteger(value) && value >= 0 && value <= 10));
    const drafts = Object.fromEntries(['email', 'essay', 'review'].filter(key => typeof raw.drafts?.[key] === 'string')
      .map(key => [key, raw.drafts[key].slice(0, 15000)]));
    const results = Object.fromEntries(Object.entries(record(raw.results))
      .filter(([key, value]) => /^(diagnostic|battle|check-\d{1,2})$/.test(key) && Number.isInteger(value) && value >= 0 && value <= 100));
    const academy = Object.fromEntries(Object.entries(record(raw.academy)).filter(([key, value]) =>
      /^writing-academy(?:-preview|:preview:v1):/.test(key) && key.length < 320 && typeof value === 'string' && value.length < 100000).slice(0, 24));
    const stat = (key, max) => Number.isSafeInteger(raw.battles?.[key])
      ? Math.max(0, Math.min(max, raw.battles[key])) : 0;
    const played = stat('played', 1_000_000);
    const battles = { played, wins: stat('wins', played), score: stat('score', played * 1000) };
    return { version: 1, battles, academy, owned, equipped, missions, drafts, results, mastery: record(raw.mastery),
      read: Array.isArray(raw.read) ? raw.read.filter(key => typeof key === 'string').slice(0, 100) : [] };
  }

  function read() {
    try {
      if (storage) {
        const raw = storage.getItem(STORAGE_KEY);
        memory = raw ? normalize(JSON.parse(raw)) : fresh();
      }
    } catch { /* retain the last usable snapshot */ }
    return structuredClone(memory);
  }

  function write(state) {
    memory = normalize(state);
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch { storage = null; }
  }

  function balance(state) {
    const earned = Object.values(state.missions).reduce((xp, score) => xp + missionXp(score), 0);
    const spent = state.owned.reduce((xp, id) => xp + (STARTER_REWARDS.includes(id) ? 0 : rewards.get(id)?.xp_price ?? 0), 0);
    return Math.max(0, Math.min(MAX_XP, STARTING_XP + earned - spent));
  }

  function reward(action, id) {
    const state = read();
    if (action === 'unequip') {
      if (!Object.hasOwn(state.equipped, id)) return 'No item is equipped in that slot.';
      delete state.equipped[id];
    } else {
      const item = rewards.get(id);
      if (!item || !['buy', 'equip'].includes(action)) return 'Unsupported demo reward.';
      const owned = state.owned.includes(id);
      if (action === 'buy') {
        if (owned) return 'You already own this item.';
        if (balance(state) < item.xp_price) return 'You need more demo XP.';
        state.owned.push(id);
      } else {
        if (!owned) return 'Purchase this item before equipping it.';
        state.equipped[item.category] = id;
      }
    }
    write(state);
    return action === 'buy' ? 'Added to your collection.' : 'Your equipment has been updated.';
  }

  return {
    read, reward,
    academyStorage: Object.freeze({
      getItem(key) { return read().academy[key] ?? null; },
      setItem(key, value) {
        const state = read();
        state.academy[key] = value;
        write(state);
      },
      removeItem(key) {
        const state = read();
        delete state.academy[key];
        write(state);
      }
    }),
    update(change) { const state = read(); change(state); write(state); },
    shop() {
      const state = read();
      return { sandboxEnabled: true, shopMode: 'sandbox', rewards: catalogue, wallet: { available: balance(state) },
        owned: state.owned.map(id => ({ ...rewards.get(id), equipped: state.equipped[rewards.get(id).category] === id })) };
    },
    reset() {
      memory = fresh();
      try { storage?.removeItem(STORAGE_KEY); } catch { storage = null; }
    }
  };
}

export function missionXp(score) {
  return score >= 9 ? 20 : score >= 7 ? 15 : 10;
}
