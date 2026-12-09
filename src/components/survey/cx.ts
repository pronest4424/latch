/** Class joiner usable from server components (the one in ui.tsx lives in a client module). */
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
