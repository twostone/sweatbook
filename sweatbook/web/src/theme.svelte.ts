import { load, save } from "./storage";

// The look is a choice per device, not per user: a phone in the gym and a desktop may differ. Light and dark still
// follow the system in every theme; app.css holds the colors under :root[data-theme].
export type Theme = "classic" | "vice";
const KEY = "theme";

export const theme = $state<{ current: Theme }>({ current: load<unknown>(KEY) === "vice" ? "vice" : "classic" });
apply();

export function setTheme(next: Theme) {
  theme.current = next;
  save(KEY, next);
  apply();
}

function apply() {
  document.documentElement.dataset.theme = theme.current;
}
