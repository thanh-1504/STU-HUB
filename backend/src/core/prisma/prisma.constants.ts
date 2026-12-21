/**
 * Pass as `options` to every PrismaPg adapter. The adapter sends times without an
 * offset, so a session in another time zone would store them hours off.
 */
export const PG_SESSION_OPTIONS = '-c timezone=UTC';
