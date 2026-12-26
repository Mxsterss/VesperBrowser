export const themes = Object.freeze({
  glass: ["Glass", "#668581"],
  graphite: ["Graphite", "#1a1d1e"],
  slate: ["Slate", "#364957"],
  forest: ["Pine", "#284738"],
  ember: ["Clay", "#714937"],
  paper: ["Paper", "#e7ebe3"],
  peak: ["Lander’s Peak", "#8e7757"],
  lake: ["Lake Braies", "#376767"],
});
export function themeName() {
  const name = Services.prefs.getStringPref("vesper.theme","glass");
  return Object.hasOwn(themes, name) ? name : "glass";
}
