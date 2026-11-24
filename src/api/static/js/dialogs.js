// Native <dialog> helpers: close buttons, a promise-based confirmation, and the toast.

import { $, append, clear, h } from "./dom.js";
import { S } from "./strings.js";

export function wireCloseButtons() {
  document.querySelectorAll("[data-close]").forEach((button) =>
    button.addEventListener("click", () => button.closest("dialog").close("cancel")),
  );
}

/**
 * confirmDialog({ title, body: string | Node[], okLabel, danger }) -> Promise<boolean>
 * Focus starts on "Không" so Enter never confirms a destructive action by accident.
 */
export function confirmDialog({ title, body, okLabel = S.yes, danger = true }) {
  const dialog = $("#confirm-dialog");
  $("#confirm-title").textContent = title;
  append(clear($("#confirm-body")), Array.isArray(body) ? body : [h("p", {}, body)]);
  const yes = $("#confirm-yes");
  yes.textContent = okLabel;
  yes.className = `btn ${danger ? "btn-danger" : "btn-primary"}`;
  $("#confirm-no").textContent = S.no;
  dialog.returnValue = "";
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
    dialog.showModal();
    $("#confirm-no").focus();
  });
}

let toastTimer = null;

export function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 4000);
}
