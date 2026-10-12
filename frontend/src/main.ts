import { api } from "./api/client";
import { state } from "./state/store";
import { initAddressTime } from "./views/addressTime";
import { initControls } from "./views/controls";
import { initMemoryMap } from "./views/memoryMap";
import { initMissCurves } from "./views/missCurves";
import { initStructure3d } from "./views/structure3d";

const $ = (id: string) => document.getElementById(id)!;

async function main() {
  try {
    state.machine = await api.machine();
  } catch (e) {
    $("sidebar").innerHTML = `<h1>Skip quadtree cache explorer</h1><div class="error">${e instanceof Error ? e.message : e}</div>`;
    return;
  }
  // Views subscribe first, so the initial build in controls reaches all of them.
  initStructure3d($("view-3d"));
  initAddressTime($("view-at"), $("at-sub"));
  initMemoryMap($("view-mm"), $("mm-sub"));
  initMissCurves($("curves"));
  initControls($("sidebar"));

  // The tab is kept in the URL hash, so a reload or a shared link opens the same one.
  const show = (tab: string) => {
    for (const b of document.querySelectorAll<HTMLButtonElement>("#tabs button")) b.classList.toggle("active", b.dataset.tab === tab);
    for (const t of document.querySelectorAll<HTMLElement>(".tab")) t.hidden = t.id !== tab;
  };
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#tabs button")) btn.onclick = () => (location.hash = btn.dataset.tab!);
  window.onhashchange = () => show(location.hash === "#curves" ? "curves" : "explore");
  window.onhashchange(new HashChangeEvent("hashchange"));
}

main();
