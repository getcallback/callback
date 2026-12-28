/**
 * Node reads the time zone of the computer once, when it starts, and Callback runs for weeks. Taking TZ away, even where there is none,
 * makes Node look again, so after a journey the next page has the time of the new place. A TZ that somebody set stays.
 */
export const noticeZone = () => { if (!process.env.TZ) delete process.env.TZ; };
