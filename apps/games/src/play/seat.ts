/** Where the player watches from. One choice, kept for every game. */
export type Seat = "chase" | "first";
export const SEAT_NAMES: Record<Seat, string> = { chase: "Chase view", first: "First person" };

export const readSeat = (): Seat => {
  try { return localStorage.getItem("seat") === "first" ? "first" : "chase"; } catch { return "chase"; }
};
export const saveSeat = (seat: Seat) => {
  try { localStorage.setItem("seat", seat); } catch { /* Session only. */ }
};
