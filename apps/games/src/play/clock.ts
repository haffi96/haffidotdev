/** Minutes, seconds and hundredths. */
export function clock(time: number) {
  const ticks = Math.round(time * 100);
  return Math.floor(ticks / 6000) + ":" + ((ticks % 6000) / 100).toFixed(2).padStart(5, "0");
}
