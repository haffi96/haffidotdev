/** One best run per sport and course. Compare and replace in one transaction
 * so that a second tab cannot overwrite a better run with an older one. */
export const replayStore = <T>(sport: string, valid: (run: T) => boolean, better: (run: T, best: T) => boolean) => {
  const memory = new Map<string, T>();
  const access = async (course: string, run?: T) => {
    const key = sport + "/" + course;
    const cached = memory.get(key);
    if (run && (!cached || better(run, cached))) memory.set(key, run);
    try {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("haffi-games-replays", 1);
        request.onupgradeneeded = () => request.result.createObjectStore("best");
        request.onerror = request.onblocked = () => reject();
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction("best", run ? "readwrite" : "readonly");
          db.close();
          tx.onabort = () => reject();
          tx.oncomplete = () => resolve();
          const store = tx.objectStore("best");
          const read = store.get(key);
          read.onsuccess = () => {
            const best = read.result as T | undefined;
            const current = memory.get(key);
            if (best && valid(best) && (!current || better(best, current))) memory.set(key, best);
            else if (run && current) store.put(current, key);
          };
        };
      });
      return { best: memory.get(key), saved: true };
    } catch {
      return { best: memory.get(key), saved: false };
    }
  };
  return access;
};
