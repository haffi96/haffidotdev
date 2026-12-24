try {
  const t = localStorage.getItem("lingua-theme");
  if (t === "dark" || t === "light") document.documentElement.dataset.theme = t;
} catch {}
const l = location.hash.slice(1).split("/")[0];
if (l && /^(?:norse|farsi|latin|dothraki|quenya|chakobsa|klingon)$/.test(l)) {
  document.documentElement.dataset.language = l;
}
