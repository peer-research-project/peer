// What the notes API and the browser agree on, in a module with no imports so both sides can read it.

/** The account the browser means; the server refuses the request when the session is another one's. */
export const NOTES_ACCOUNT_HEADER = "x-peer-account";
/** Whole notes answered at once. */
export const NOTES_FETCH_MAX = 20;
/** One note's JSON, in characters. A long paper's notes are some tens of thousands. */
export const NOTE_MAX_CHARS = 2_000_000;
