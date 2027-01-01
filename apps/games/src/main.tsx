import { render } from "@solidjs/web";
import "./style.css";
import { enableOffline } from "./ui/Install.tsx";

const path = location.pathname.replace(/\/+$/, "");
if (path === "/lab") await import("./lab.ts");
else {
  enableOffline();
  const Page = path === "/kayak" ? (await import("./ui/Kayak.tsx")).Kayak
    : path === "/snow" ? (await import("./ui/Snow.tsx")).Snow
    : path === "/surf" ? (await import("./ui/Surf.tsx")).Surf
    : (await import("./ui/Hub.tsx")).Hub;
  render(() => <Page />, document.getElementById("app")!);
}
