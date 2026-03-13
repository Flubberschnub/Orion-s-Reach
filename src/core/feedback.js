import { app } from "./app-context.js";

export function makeMessage(hour, text) {
  return { hour, text };
}

export function showToast(text) {
  app.dom.toast.textContent = text;
  app.dom.toast.classList.remove("hidden");
  app.ui.toastTimer = 2600;
}
