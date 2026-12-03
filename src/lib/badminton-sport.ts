// PICKLEBALL (Sartay 03/12 : « Simon Baugnée commence avec sa classe un cycle de pickleball : il faut geler les scores ELO de
// sa classe, lancer un cycle de pickleball pour ses élèves ; les élèves commencent avec l'ELO de badminton ; ce sont les mêmes
// thèmes, les mêmes handicaps, l'organisation reste la même, mais c'est, pour lui, du pickleball »). Module PUR.
//
// Une séance de pickleball est une séance du moteur badminton (même organisation : matchs, tournois, thèmes, handicaps,
// scouting, votes) dont la séance-type ou le cycle s'appelle « Pickleball ». Ses matchs ont leur PROPRE classement ELO, qui
// part de l'ELO de badminton de chacun ; le badminton de ces élèves est gelé (le pickleball ne le change pas).
export type BmSport = "BADMINTON" | "PICKLEBALL";
export const isPickleball = (name: string | null | undefined): boolean => !!name && /pickle/i.test(name);
export const sportName = (s: BmSport): string => (s === "PICKLEBALL" ? "Pickleball" : "Badminton");
export const sportEmoji = (s: BmSport): string => (s === "PICKLEBALL" ? "🏓" : "🏸");
export const sportTitle = (s: BmSport): string => `${sportEmoji(s)} ${sportName(s)}`;
