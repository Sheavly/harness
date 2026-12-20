/**
 * The most rounds the registry tells its listeners of one change: a listener that changes presence
 * in its callback starts another round, and one that does it every time would never stop. Past it
 * the listeners still behind are reported and left with what they heard.
 */
export const MAX_PRESENCE_ROUNDS = 32;
