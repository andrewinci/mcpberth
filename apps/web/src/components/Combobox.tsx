import type { FieldOption } from "@mcpberth/shared";
import { useId, useState } from "react";
import { Input } from "./ui";

/** A select that can be searched by typing. */
export function Combobox({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: FieldOption[];
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = options.find((option) => option.value === value)?.label ?? value;
  const matches = options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()));

  const show = () => {
    if (open) return;
    setQuery("");
    setActive(
      Math.max(
        0,
        options.findIndex((o) => o.value === value),
      ),
    );
    setOpen(true);
  };
  const pick = (option: FieldOption) => {
    onChange(option.value);
    setOpen(false);
  };

  return (
    <div className="relative space-y-1 text-sm">
      <label htmlFor={id} className="block">
        {label}
      </label>
      <Input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && matches[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        placeholder={open ? "Type to search" : undefined}
        value={open ? query : selected}
        onFocus={show}
        onClick={show}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return show();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((i) => Math.min(Math.max(i + step, 0), matches.length - 1));
          } else if (e.key === "Enter" && open) {
            // Choose the option rather than submitting the form.
            e.preventDefault();
            if (matches[active]) pick(matches[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md border border-neutral-300 bg-white py-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
        >
          {matches.map((option, index) => (
            <li
              key={option.value}
              id={`${id}-${index}`}
              role="option"
              aria-selected={option.value === value}
              className={`cursor-pointer px-3 py-2 sm:py-1.5 ${index === active ? "bg-neutral-100 dark:bg-neutral-800" : ""} ${option.value === value ? "font-semibold" : ""}`}
              // Keeps the input focused, so that the list is still there for the click.
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => pick(option)}
            >
              {option.label}
            </li>
          ))}
          {matches.length === 0 && <li className="px-3 py-1.5 text-neutral-500">No matches</li>}
        </ul>
      )}
    </div>
  );
}
