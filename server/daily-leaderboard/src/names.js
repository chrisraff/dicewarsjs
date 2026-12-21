// Always normalize the submitted value again on the Worker. Reserved names
// and blocked terms are server-only and produce a separate rejection code.
export { NAME_MAX_LENGTH, normalizeName } from '../../../src/game/dailySubmission.js';

const RESERVED = new Set(['admin', 'administrator', 'moderator', 'mod', 'system', 'dicewars']);

const BLOCKED = ['fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'retard', 'rape'];

// Fold compatibility forms before removing separators. The stored name stays NFC.
function squash(name) {
  return name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[0]/g, 'o')
    .replace(/[1|!]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[4@]/g, 'a')
    .replace(/[5$]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/[^a-z]/g, '');
}

export function isBlockedName(name) {
  const squashed = squash(name);
  return RESERVED.has(squashed) || BLOCKED.some(word => squashed.includes(word));
}
