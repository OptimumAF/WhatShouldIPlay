import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

export function HelpTip({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const { i18n } = useTranslation();
  const id = useId();
  // These controls can appear inside checkbox labels. Never activate the checkbox.
  return <>
    <span role="button" className="help-tip" tabIndex={0} aria-expanded={open}
      aria-label={i18n.language.startsWith("es") ? "Más información" : "More information"}
      aria-controls={open ? id : undefined}
      onClick={event => {
        event.preventDefault();
        event.stopPropagation();
        setOpen(value => !value);
      }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
        } else if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          if (!event.repeat) setOpen(value => !value);
        }
      }}>?</span>
    {open && <span id={id} className="help-tip-bubble" role="status" onClick={event => event.preventDefault()}>{text}</span>}
  </>;
}
