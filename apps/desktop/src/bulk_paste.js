// Apply one edit for long multi-line pastes. Typing, plain single-line
// pastes and short lists retain the platform's ordinary editing history.
(() => {
  const field = document.getElementById("native-manual-games");
  if (!field || field.dataset.bulkPaste) return;
  field.dataset.bulkPaste = "ready";
  field.addEventListener("paste", event => {
    if (event.defaultPrevented || field.disabled || field.readOnly) return;
    const text = event.clipboardData?.getData("text/plain");
    if (!text || text.length < 4096 || !/[\r\n]/.test(text)) return;
    event.preventDefault();
    field.setRangeText(text.replace(/\r\n?/g, "\n"), field.selectionStart, field.selectionEnd, "end");
    // A programmatic range edit does not emit the input event Dioxus needs.
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
})();
