"use client";

import { type KeyboardEvent, useContext, useEffect, useState } from "react";
import {
  ComboBox as AriaComboBox,
  ComboBoxStateContext,
  Input,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
} from "react-aria-components";

export type ComboBoxProps = {
  readonly label: string;
  readonly value: string;
  readonly suggestions: readonly string[];
  readonly onChange: (value: string) => void;
  readonly onFocus?: () => void;
  readonly onPick?: (value: string) => void;
  readonly onBlur?: () => void;
  readonly placeholder?: string;
  readonly className?: string;
};

type Suggestion = { readonly id: string };

/**
 * Enter with no suggestion highlighted sends the form, as in a plain field; with one highlighted it only takes it.
 * While the list is closed the browser sends the form itself; while it is open React Aria holds Enter back.
 */
const submitUnlessHighlighted = (event: KeyboardEvent<HTMLInputElement>) => {
  const input = event.currentTarget;
  const open = input.getAttribute("aria-expanded") === "true";
  if (event.key !== "Enter" || !open || input.hasAttribute("aria-activedescendant")) return;
  input.form?.requestSubmit();
};

/**
 * React Aria opens the list only as the text changes, so suggestions that arrive after the typing stopped would wait
 * for the next key. They open the list instead, unless they only repeat the suggestion just picked.
 */
const OpenOnArrival = ({ suggestions, picked }: { readonly suggestions: readonly string[]; readonly picked: string | null }) => {
  const state = useContext(ComboBoxStateContext);
  const arrived = suggestions.join("\n");
  useEffect(() => {
    if (state === null || state.isOpen || !state.isFocused || arrived === "") return;
    if (state.inputValue === picked && arrived === picked) return;
    state.open();
  }, [arrived]);
  return null;
};

/**
 * Only a suggestion picked from the list is selected, and only while the text still reads it: typing a seen value
 * does not select it, and once the text is edited, dismissing the list keeps the edit rather than the old pick.
 */
export const ComboBox = ({
  label,
  value,
  suggestions,
  onChange,
  onFocus,
  onPick,
  onBlur,
  placeholder,
  className = "ds-combobox",
}: ComboBoxProps) => {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <AriaComboBox<Suggestion>
      className={className}
      inputValue={value}
      onInputChange={onChange}
      selectedKey={picked === value ? picked : null}
      onSelectionChange={(key) => {
        if (key === null) return;
        setPicked(String(key));
        onChange(String(key));
        onPick?.(String(key));
      }}
      onFocus={onFocus}
      onBlur={onBlur}
      items={suggestions.map((id) => ({ id }))}
      allowsCustomValue
    >
      <OpenOnArrival suggestions={suggestions} picked={picked} />
      <Label>{label}</Label>
      <Input placeholder={placeholder} spellCheck={false} onKeyDown={submitUnlessHighlighted} />
      <Popover className="ds-combobox-popover" placement="bottom start" offset={4}>
        <ListBox<Suggestion> className="ds-combobox-list">
          {(item) => (
            <ListBoxItem className="ds-combobox-option" id={item.id} textValue={item.id}>
              {item.id}
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </AriaComboBox>
  );
};
