import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/Button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandSeparator,
} from "~/components/Command";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/Popover";
import {
  type AllOptions,
  POPULAR,
  allOptions,
  isValidOption,
  modelName,
  oaiEncodings,
  oaiModels,
  openSourceModels,
} from "~/models";

export function EncoderSelect(props: {
  value: AllOptions;
  onChange: (value: AllOptions) => void;
  isLoading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { value } = props;

  const onSelect = (v: AllOptions) => () => {
    setOpen(false);
    if (isValidOption(v)) {
      props.onChange(v);
    } else {
      console.error("Invalid option", v, allOptions.options);
    }
  };

  return (
    <div className="min-w-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            role="combobox"
            className="h-8 max-w-full justify-between gap-1 px-2 font-normal"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate">{modelName(value)}</span>
              {props.isLoading && (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-700 border-b-transparent" />
              )}
            </span>
            <ChevronDown size={14} className="shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="max-h-[70vh] overflow-auto p-0 pb-2">
          <Command>
            <CommandInput placeholder="Search model or encoder..." />
            <CommandEmpty>No model or encoder found.</CommandEmpty>
            <CommandGroup heading="Popular">
              {POPULAR.map((value) => (
                <CommandItem
                  key={value}
                  // Search matches the name and the id
                  value={`${modelName(value)} ${value}`}
                  onSelect={onSelect(value)}
                >
                  {modelName(value)}
                </CommandItem>
              ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="Open-Source Models">
              {openSourceModels.options
                .filter((x) => !POPULAR.includes(x))
                .map((value) => (
                  <CommandItem
                    key={value}
                    // Search matches the name and the id
                    value={`${modelName(value)} ${value}`}
                    onSelect={onSelect(value)}
                  >
                    {modelName(value)}
                  </CommandItem>
                ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="OpenAI Encodings">
              {oaiEncodings.options
                .filter((x) => !POPULAR.includes(x))
                .map((value) => (
                  <CommandItem
                    key={value}
                    // Search matches the name and the id
                    value={`${modelName(value)} ${value}`}
                    onSelect={onSelect(value)}
                  >
                    {modelName(value)}
                  </CommandItem>
                ))}
            </CommandGroup>

            <CommandSeparator />

            <CommandGroup heading="OpenAI Models">
              {oaiModels.options
                .filter((x) => !POPULAR.includes(x))
                .map((value) => (
                  <CommandItem
                    key={value}
                    // Search matches the name and the id
                    value={`${modelName(value)} ${value}`}
                    onSelect={onSelect(value)}
                  >
                    {modelName(value)}
                  </CommandItem>
                ))}
            </CommandGroup>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
