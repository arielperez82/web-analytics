"use client";

import { ComboBox as AriaComboBox, Input, Label, ListBox, ListBoxItem, Popover } from "react-aria-components";

export type ComboBoxProps = {
  readonly label: string;
  readonly value: string;
  readonly suggestions: readonly string[];
  readonly onChange: (value: string) => void;
  readonly onFocus?: () => void;
  readonly placeholder?: string;
  readonly className?: string;
};

type Suggestion = { readonly id: string };

export const ComboBox = ({ label, value, suggestions, onChange, onFocus, placeholder, className = "ds-combobox" }: ComboBoxProps) => (
  <AriaComboBox<Suggestion>
    className={className}
    inputValue={value}
    onInputChange={onChange}
    onFocus={onFocus}
    items={suggestions.map((id) => ({ id }))}
    allowsCustomValue
  >
    <Label>{label}</Label>
    <Input placeholder={placeholder} spellCheck={false} />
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
