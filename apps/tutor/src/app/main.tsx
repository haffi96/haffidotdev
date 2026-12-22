import { render } from "@solidjs/web";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/wght-italic.css";
import "@fontsource-variable/noto-naskh-arabic/wght.css";
import "../style.css";
import { App } from "./App";

render(() => <App />, document.getElementById("app")!);
