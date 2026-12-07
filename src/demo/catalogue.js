import { rewardArtworkPath } from '../vocabulary/rewards-art.js';
import { REWARDS } from '../vocabulary/rewards-catalog.js';
import { PREMIUM_COLLECTIONS, ORIGINAL_ANIMATED_EFFECTS } from '../vocabulary/rewards-premium-registry.js';
import { AVATAR_COLLECTIONS } from '../vocabulary/rewards-avatars.js';

const avatarName = id => id.slice(7).split('-').map(word => word[0].toUpperCase() + word.slice(1)).join(' ');
const cosmetics = [
  ...REWARDS.map(({ id, category, name, price, description }) => [id, category, name, price, description]),
  ...PREMIUM_COLLECTIONS.filter(collection => collection.id !== 'dreamwave').flatMap(collection => collection.rewards),
  ...ORIGINAL_ANIMATED_EFFECTS.map(([id, name, price]) => [id, 'effects', name, price]),
  ...Object.keys(AVATAR_COLLECTIONS).map((id, index) => [id, 'avatars', avatarName(id), index < 4 ? 0 : 1200])
];

export const catalogue = Object.freeze(cosmetics.filter(([id]) => Boolean(rewardArtworkPath(id))).map(([reward_id, category, name, xp_price, description = '']) =>
  Object.freeze({ reward_id, category, name, xp_price, description })));
