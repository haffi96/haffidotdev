import { render } from "@solidjs/web";
import "./style.css";
import { Hub } from "./ui/Hub.tsx";
import { Surf } from "./ui/Surf.tsx";

const path = location.pathname.replace(/\/+$/, "");
if (path === "/lab") await import("./lab.ts");
else {
  document.title = path === "/surf" ? "Emerald Bay · Surf" : "Games · haffi.dev";
  render(() => (path === "/surf" ? <Surf /> : <Hub />), document.getElementById("app")!);
}
