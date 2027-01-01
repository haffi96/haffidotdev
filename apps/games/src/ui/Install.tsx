import { createSignal, Show } from "solid-js";

type Prompt = Event & { prompt(): Promise<unknown> };
const [install, setInstall] = createSignal<Prompt>();
const [status, setStatus] = createSignal("");
const [installed, setInstalled] = createSignal(matchMedia("(display-mode: standalone)").matches);

export const enableOffline = () => {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  addEventListener("beforeinstallprompt", e => {
    e.preventDefault();
    setInstall(e as Prompt);
  });
  addEventListener("appinstalled", () => setInstalled(true));
  // Only download every model after the player requests offline play.
  void navigator.serviceWorker.getRegistration("/").then(reg => {
    if (reg?.active) setStatus("Ready offline");
  }).catch(() => {});
};

const download = async () => {
  setStatus("Saving game…");
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    const worker = reg.installing;
    if (worker) await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (worker.state === "redundant") reject();
        if (worker.state === "activated" || worker.state === "installed") resolve();
      };
      worker.addEventListener("statechange", check);
      check();
    });
    setStatus("Ready offline");
  } catch { setStatus(""); throw new Error("Offline download failed"); }
};

export const Install = () => {
  let dialog!: HTMLDialogElement;
  const [failed, setFailed] = createSignal(false);
  return <>
    <button type="button" class="min-h-11 border border-cream/45 px-4 text-sm font-semibold hover:bg-cream/15" onClick={() => dialog.showModal()}>
      {installed() ? "Offline play" : "Install"}
    </button>
    <dialog ref={dialog} class="logbook" aria-labelledby="install-title">
      <h2 id="install-title" class="display pt-7 text-4xl">Take Games with you</h2>
      <Show when={!installed()}>
        <Show when={install()} fallback={<p class="mt-4">Open your browser’s Share or menu button and choose <strong>Add to Home Screen</strong> or <strong>Install app</strong> if available.</p>}>
          {prompt => <button type="button" class="mt-5 bg-coral px-5 py-3 font-bold text-deep" onClick={async () => {
            try { await prompt().prompt(); } finally { setInstall(undefined); }
          }}>Install Games</button>}
        </Show>
      </Show>
      <Show when={import.meta.env.PROD && "serviceWorker" in navigator}>
        <p class="mt-5 text-sm">Save both games and all riders for offline play on this device. Close all Games tabs and reopen to use the latest download.</p>
        <button type="button" class="mt-3 bg-cream/15 px-4 py-3 font-medium" disabled={!!status()} onClick={() => {
          setFailed(false);
          void download().catch(() => setFailed(true));
        }}>{status() || "Save for offline play"}</button>
        <Show when={failed()}><p role="alert">Check your connection and free space, then try again.</p></Show>
      </Show>
      <button type="button" class="mt-5 block min-h-11 font-bold text-marigold" onClick={() => dialog.close()}>Done</button>
    </dialog>
  </>;
};
