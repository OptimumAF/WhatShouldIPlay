import type { ClipboardEvent } from "react";

// Chromium can spend seconds inserting thousands of line breaks one by one.
// Replace just the selected range in a single edit for long multiline lists.
// Keep ordinary pastes on the browser's native editing and undo path.
export function pasteTitleList(event: ClipboardEvent<HTMLTextAreaElement>, update: (value: string) => void) {
  const field = event.currentTarget;
  const text = event.clipboardData.getData("text/plain");
  if (field.readOnly || field.disabled || !/[\r\n]/.test(text) || text.length < 4096) return;
  event.preventDefault();
  field.setRangeText(text.replace(/\r\n?/g, "\n"), field.selectionStart, field.selectionEnd, "end");
  update(field.value);
}
