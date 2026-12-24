/** the same as `engines` in package.json, which nothing enforces. */
export const NEEDED_NODE = '22.13';

/**
 * what to tell someone whose node cannot run the rest, or null when it can. in
 * both languages at once: whatever knows the reader's is not loaded yet.
 */
export function tooOld(running: string): string | null {
  const [major = 0, minor = 0] = running.split('.').map(Number);
  const [neededMajor = 0, neededMinor = 0] = NEEDED_NODE.split('.').map(Number);
  if (major > neededMajor || (major === neededMajor && minor >= neededMinor)) return null;
  return [
    `balise demande Node ${NEEDED_NODE} ou plus récent, et tourne ici sur ${running}.`,
    `balise needs Node ${NEEDED_NODE} or newer, and is running on ${running}.`,
  ].join('\n');
}
