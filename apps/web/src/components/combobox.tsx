import { Check, ChevronsUpDown, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
  group?: string;
  /** Extra text matched by the search (e.g. the group name). */
  keywords?: string[];
  hint?: ReactNode;
}

interface ComboboxProps {
  id?: string;
  value: string | null;
  /** Free text when the user picked "Add …" (only with allowCreate). */
  createdLabel?: string | null;
  options: ComboboxOption[];
  onChange: (value: string | null) => void;
  onCreate?: (label: string) => void;
  placeholder: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  invalid?: boolean;
  className?: string;
}

/** Matches on labels/keywords only — option values are ids. Accent-insensitive. */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ł/g, "l")
    .toLowerCase();

function matchKeywords(_value: string, search: string, keywords?: string[]) {
  if (!search) return 1;
  const needle = fold(search.trim());
  return (keywords ?? []).some((k) => fold(k).includes(needle)) ? 1 : 0;
}

/** Searchable select with optional "create new" entry (payees, categories). */
export function Combobox({
  id,
  value,
  createdLabel,
  options,
  onChange,
  onCreate,
  placeholder,
  searchPlaceholder,
  disabled,
  invalid,
  className,
}: ComboboxProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const selected = options.find((o) => o.value === value);
  const label = selected?.label ?? createdLabel ?? null;
  const trimmed = search.trim();
  const exactMatch = options.some((o) => o.label.toLowerCase() === trimmed.toLowerCase());

  const groups = new Map<string, ComboboxOption[]>();
  for (const option of options) {
    const key = option.group ?? "";
    groups.set(key, [...(groups.get(key) ?? []), option]);
  }

  const pick = (next: string | null) => {
    onChange(next);
    setOpen(false);
    setSearch("");
  };

  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid}
          disabled={disabled}
          className={cn(
            "w-full justify-between font-normal aria-invalid:border-destructive",
            !label && "text-muted-foreground",
            className,
          )}
        >
          <span className="truncate">{label ?? placeholder}</span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command filter={matchKeywords}>
          <CommandInput
            placeholder={searchPlaceholder ?? placeholder}
            value={search}
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>{t("transactions.noResults")}</CommandEmpty>
            {onCreate && trimmed && !exactMatch && (
              <CommandGroup forceMount>
                <CommandItem
                  forceMount
                  value={`__create__${trimmed}`}
                  keywords={[trimmed]}
                  onSelect={() => {
                    onCreate(trimmed);
                    setOpen(false);
                    setSearch("");
                  }}
                >
                  <Plus />
                  {t("transactions.createPayee", { name: trimmed })}
                </CommandItem>
              </CommandGroup>
            )}
            {[...groups].map(([group, items]) => (
              <CommandGroup key={group} heading={group || undefined}>
                {items.map((option) => (
                  <CommandItem
                    key={option.value}
                    value={option.value}
                    keywords={[option.label, ...(option.keywords ?? [])]}
                    onSelect={() => pick(option.value)}
                  >
                    <Check
                      className={cn("size-4", option.value === value ? "opacity-100" : "opacity-0")}
                    />
                    <span className="flex-1 truncate">{option.label}</span>
                    {option.hint}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
