import { emptyCareer, restore, type Career } from "@haffi/engine/progress";

const key = "games.career.v1";
export const readCareer = () => {
  try { return restore(localStorage.getItem(key)); } catch { return emptyCareer(); }
};
export const saveCareer = (career: Career) => {
  try { localStorage.setItem(key, JSON.stringify(career)); } catch { /* Continue in memory. */ }
};
