import { render } from "solid-js/web";
import { Log } from "./log";
import { type Read } from "./viewer";
import css from "./log.css?inline";

// Each panel owns its DOM, cache and keyboard listeners.
export function mount(element: HTMLElement, read: Read, scope?: string) {
  const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent =
    css +
    ":host {display:block;height:100%;--jello-height:100%;--jello-error-height:120px} .root {height:100%}";
  const root = document.createElement("div");
  root.className = "root";
  root.tabIndex = -1;
  shadow.replaceChildren(style, root);
  const dispose = render(() => <Log scope={scope} read={read} container={root} />, root);
  root.focus({ preventScroll: true });
  return () => {
    dispose();
    shadow.replaceChildren();
  };
}
