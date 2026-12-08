import { studentIdentityView } from '../vocabulary/rewards-equipped-home.js';
import { catalogue } from './catalogue.js';
import { loadUnit, mark, questionsFor } from './vocabulary.js';

const ROUND_SIZE = 10;
const ROUND_MS = 60_000;
const COUNTDOWN_MS = 5_000;
const POINTS = 100;
const CLASS = { id: 'demo-class', name: 'Demo ESL Class' };
const roster = [
  ['Leni Vale', 'neon-runner', 'cyber-pulse-frame', 'neon-hacker-badge', 'cyber-legend', .72, 3300],
  ['Milo Fenwick', 'forest-ranger', 'gold-frame', 'forest-guardian-badge', 'the-pathfinder', .58, 4400],
  ['Nia Ashcombe', 'lunar-mage', 'astral-halo-frame', 'starseer-emblem', 'word-wizard', .86, 3050],
  ['Rafi Calder', 'voxel-architect', 'voxel-master-frame', 'diamond-block-badge', 'master-builder', .78, 3350],
  ['Iona Wren', 'ocean-navigator', 'aurora-frame', 'ocean-explorer-badge', 'language-ace', .66, 4200],
  ['Arlo Bellmere', 'wasteland-survivor', 'survivor-frame', 'last-explorer-badge', 'the-pathfinder', .70, 3800],
  ['Mina Alder', 'sakura-kitsune', 'scholar-frame', 'sakura-spirit-badge', 'word-explorer', .54, 4750],
  ['Tavi Moss', 'night-scholar', 'gold-frame', 'midnight-scholar-badge', 'language-ace', .93, 2950],
  ['Esme Lowen', 'pocket-dragon', 'aurora-frame', 'pixel-badge', 'word-wizard', .65, 4050, 'Away'],
  ['Joss Emberly', 'shadow-fox', 'scholar-frame', 'forest-guardian-badge', 'word-explorer', .76, 3700, 'Offline']
].map(([display_name, avatar, frame, badge, title, accuracy, pace, availability = 'Online'], index) => {
  const avatarId = 'avatar-' + avatar;
  const owned = [avatarId, frame, badge, title].map(id => catalogue.find(item => item.reward_id === id))
    .filter(Boolean).map(item => ({ ...item, equipped: true }));
  return {
    id: 'peer-' + index, display_name, avatarId, availability, accuracy, pace,
    identity: studentIdentityView({ shopMode: 'sandbox', sandboxEnabled: true, rewards: catalogue, owned }, display_name)
  };
});

function shuffle(rows, random) {
  const shuffled = [...rows];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

export async function buildDemoRound(unit, random = Math.random) {
  const content = await loadUnit(unit);
  const nonce = String(random());
  const questions = [];
  for (const target of shuffle(content.occurrences, random)) {
    const [built] = questionsFor(content, 'meaning', [target.occurrenceId], 'recognise', nonce + ':' + questions.length);
    const { prompt, options, responseMode } = built.question;
    if (responseMode !== 'choice' || new Set(options).size !== 4) continue;
    const correct = options.map(option => mark(built, option));
    if (correct.filter(Boolean).length !== 1) continue;
    questions.push({ id: target.occurrenceId, prompt, options, answer: correct.indexOf(true) });
    if (questions.length === ROUND_SIZE) return questions;
  }
  throw new Error('This unit does not have enough battle questions.');
}

export function createDemoBattles(store, name, { random = Math.random, incoming = true } = {}) {
  const player = { id: 'demo-player', display_name: name, role: 'student' };
  let match;
  let timer;
  let listener;
  let disposed = false;
  let nextId = 0;
  let incomingAt = incoming ? Date.now() + 9500 : Infinity;

  function createMatch(peer, unit, questions, incomingInvite = false) {
    return {
      id: String(++nextId), peer, unit, questions, incomingInvite, status: 'pending',
      ownAnswers: [], peerAnswers: [], nextAt: Date.now() + (incomingInvite ? 60_000 : 1450 + random() * 1300)
    };
  }

  function score(answers) {
    return answers.filter(Boolean).length * POINTS;
  }

  function settle() {
    match.finished = true;
    const own = score(match.ownAnswers);
    const other = score(match.peerAnswers);
    match.outcome = own > other ? 'won' : own < other ? 'lost' : 'draw';
    store.update(state => {
      const stats = state.battles;
      state.battles = { played: stats.played + 1, wins: stats.wins + Number(match.outcome === 'won'), score: stats.score + own };
      state.results.battle = own / ROUND_SIZE;
    });
  }

  function advance(now) {
    if (!match || match.finished) return;
    if (match.status === 'pending' && now >= match.nextAt) {
      if (match.incomingInvite) match.status = 'cancelled';
      else if (match.peer.availability === 'Away' || random() < .08) match.status = 'declined';
      else {
        match.status = 'accepted';
        match.nextAt = now + 900 + random() * 1500;
      }
    }
    if (match.status !== 'accepted') return;
    if (!match.opponentReady && now >= match.nextAt) match.opponentReady = true;
    if (match.ready && match.opponentReady && !match.startsAt) {
      match.startsAt = now + COUNTDOWN_MS;
      match.endsAt = match.startsAt + ROUND_MS;
      match.nextAt = match.startsAt + match.peer.pace;
    }
    if (!match.startsAt) return;
    while (match.peerAnswers.length < ROUND_SIZE && match.nextAt <= now && match.nextAt < match.endsAt) {
      match.peerAnswers.push(random() < match.peer.accuracy);
      match.nextAt += match.peer.pace * (.7 + random() * .6);
    }
    if (now >= match.endsAt || (match.ownAnswers.length === ROUND_SIZE && match.peerAnswers.length === ROUND_SIZE)) settle();
  }

  function schedule() {
    clearTimeout(timer);
    if (disposed) return;
    const now = Date.now();
    let wake = incomingAt;
    if (match?.status === 'pending' || (match?.status === 'accepted' && !match.opponentReady)) wake = match.nextAt;
    if (match?.startsAt && !match.finished) {
      wake = now < match.startsAt ? match.startsAt
        : Math.min(match.endsAt, match.peerAnswers.length < ROUND_SIZE ? match.nextAt : Infinity);
    }
    if (!Number.isFinite(wake)) return;
    timer = setTimeout(async () => {
      if (!match && Date.now() >= incomingAt) {
        incomingAt = Infinity;
        const peer = roster[2];
        try {
          const questions = await buildDemoRound(1, random);
          if (!disposed && !match && nextId === 0) match = createMatch(peer, 1, questions, true);
        } catch { /* The outgoing challenge flow still reports content load errors. */ }
      }
      if (disposed) return;
      advance(Date.now());
      schedule();
      listener?.();
    }, Math.max(0, wake - now));
  }

  function ranking() {
    const peers = roster.map((peer, index) => ({
      id: peer.id, name: peer.display_name, avatarId: peer.avatarId,
      wins: Math.max(1, 9 - index), played: 13 - index, score: 7600 - index * 650
    }));
    const { played, wins, score } = store.read().battles;
    if (played) peers.push({ id: player.id, name, avatarId: store.read().equipped.avatars, played, wins, score });
    return peers.sort((a, b) => b.wins - a.wins || b.score - a.score);
  }

  function status() {
    const { id, peer, unit, questions, incomingInvite, ownAnswers, peerAnswers, startsAt, endsAt, finished } = match;
    const next = questions[ownAnswers.length];
    return {
      id, status: match.status, unitNumber: unit, classId: CLASS.id, className: CLASS.name, rivalId: peer.id,
      challengerId: incomingInvite ? peer.id : player.id,
      challengerName: incomingInvite ? peer.display_name : name, opponentName: incomingInvite ? name : peer.display_name,
      avatarId: store.read().equipped.avatars, opponentAvatarId: peer.avatarId,
      ready: Boolean(match.ready), opponentReady: Boolean(match.opponentReady), startsAt, endsAt,
      answered: ownAnswers.length, opponentAnswered: peerAnswers.length, total: ROUND_SIZE,
      score: score(ownAnswers), opponentScore: score(peerAnswers), liveOpponentScore: score(peerAnswers),
      question: next && startsAt && Date.now() >= startsAt && !finished
        ? { id: next.id, prompt: next.prompt, options: next.options } : null,
      finished: Boolean(finished), outcome: match.outcome
    };
  }

  function lobby() {
    const pending = match?.status === 'pending' ? [{
      id: match.id, status: match.status, challenger_id: match.incomingInvite ? match.peer.id : player.id,
      opponent_id: match.incomingInvite ? player.id : match.peer.id, unit_number: match.unit
    }] : [];
    return {
      me: player.id, avatarId: store.read().equipped.avatars,
      students: roster, pending, active: [], ranking: ranking()
    };
  }

  function leave() {
    match = null;
    incomingAt = Infinity;
    clearTimeout(timer);
  }

  async function request({ action, unitNumber, opponentId, battleId, index, choice }) {
    advance(Date.now());
    if (action === 'classes') return { classes: [CLASS] };
    if (action === 'lobby') return lobby();
    if (action === 'challenge') {
      const peer = roster.find(row => row.id === opponentId);
      if (!peer || peer.availability === 'Offline') throw new Error('This classmate is unavailable.');
      leave();
      const questions = await buildDemoRound(unitNumber, random);
      if (disposed) throw new Error('The demo arena is closed.');
      match = createMatch(peer, unitNumber, questions);
      schedule();
      return { id: match.id };
    }
    if (!match || battleId !== match.id) throw new Error('This invitation is no longer available.');
    if (action === 'status') return status();
    if (['accept', 'decline', 'cancel'].includes(action)) {
      if (match.status !== 'pending') throw new Error('This invitation is no longer available.');
      if (action === 'accept') {
        match.status = 'accepted';
        match.nextAt = Date.now() + 900 + random() * 1500;
      } else {
        match.status = action === 'decline' ? 'declined' : 'cancelled';
      }
      schedule();
      return { status: match.status };
    }
    if (action === 'ready' && match.status === 'accepted') {
      match.ready = true;
      advance(Date.now());
      schedule();
      return status();
    }
    if (action === 'answer') {
      const current = status();
      if (!current.question || index !== current.answered || !Number.isInteger(choice) || choice < 0 || choice > 3) {
        throw new Error('The battle is not accepting this answer.');
      }
      const correct = match.questions[index].answer === choice;
      match.ownAnswers.push(correct);
      advance(Date.now());
      schedule();
      return { correct, progress: status() };
    }
    throw new Error('Unknown battle action.');
  }

  return {
    profile: () => player,
    async invoke(payload) {
      return { data: await request(payload) };
    },
    identity(displayName) {
      return displayName === name ? studentIdentityView(store.shop(), name)
        : roster.find(peer => peer.display_name === displayName)?.identity;
    },
    subscribe(callback) {
      listener = callback;
      schedule();
      return () => { listener = null; };
    },
    leave,
    dispose() { disposed = true; leave(); }
  };
}
