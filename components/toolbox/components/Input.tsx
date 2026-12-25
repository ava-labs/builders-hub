'use client';

import type React from 'react';

import { useState, useEffect, useId, type InputHTMLAttributes } from 'react';
import { cn } from '../lib/utils';
import { Check } from 'lucide-react';

interface RawInputProps extends InputHTMLAttributes<HTMLInputElement> {
  error?: string | null | React.ReactNode;
}

export function RawInput({ className, error, ...props }: RawInputProps) {
  return (
    <input
      className={cn(
        'h-10 w-full rounded-none px-3.5 text-[14px]',
        'bg-white dark:bg-zinc-950',
        'border',
        error
          ? 'border-red-500 focus:border-red-600 dark:border-red-700'
          : 'border-zinc-200 hover:border-zinc-400 focus:border-zinc-900 dark:border-zinc-800 dark:hover:border-zinc-600 dark:focus:border-zinc-300',
        'text-zinc-900 dark:text-zinc-100',
        'placeholder:text-zinc-400 dark:placeholder:text-zinc-600',
        'transition-colors',
        'focus:outline-none',
        '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
        props.disabled
          ? 'cursor-not-allowed bg-zinc-50 text-zinc-500 hover:border-zinc-200 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-800'
          : '',
        className,
      )}
      {...props}
    />
  );
}

export interface Suggestion {
  title: string;
  value: string;
  description: string;
}

interface InputProps extends Omit<RawInputProps, 'onChange'> {
  label: string;
  unit?: string;
  onChange?: (newValue: string) => void;
  helperText?: string | React.ReactNode;
  button?: React.ReactNode;
  error?: string | null | React.ReactNode;
  suggestions?: Suggestion[];
}

export function Input({
  label,
  unit,
  className,
  onChange,
  id,
  helperText,
  button,
  error,
  suggestions,
  ...props
}: InputProps) {
  const [inputValue, setInputValue] = useState(props.value?.toString() || props.defaultValue?.toString() || '');
  // Most callers pass no id: the label needs one to name the field
  const autoId = useId();
  const inputId = id ?? autoId;
  // The error or helper text box: a screen reader reads it with the field
  const descId = `${inputId}-desc`;

  // An empty field is not wrong before the user acts: hold back an error that is there from the first render
  const [initialError] = useState(() => (inputValue === '' ? error : null));
  const [touched, setTouched] = useState(false);
  const shownError = !touched && inputValue === '' && (error === initialError || props.disabled) ? null : error;

  // Sync inputValue with props.value when it changes
  useEffect(() => {
    if (props.value !== undefined) {
      setInputValue(props.value.toString());
    }
  }, [props.value]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setInputValue(newValue);
    setTouched(true);
    onChange?.(newValue);
  };

  const handleSuggestionClick = (suggestion: Suggestion) => {
    setInputValue(suggestion.value);
    onChange?.(suggestion.value);
    // Focus the input after selection
    const inputElement = document.getElementById(inputId);
    if (inputElement) {
      inputElement.focus();
    }
  };

  return (
    <div className="mb-6 space-y-2">
      {label && (
        <label htmlFor={inputId} className="block text-[13.5px] font-medium text-zinc-900 dark:text-zinc-100">
          {label}
        </label>
      )}

      <div className="relative">
        <div className="flex">
          <RawInput
            {...props}
            id={inputId}
            value={inputValue}
            onChange={handleChange}
            onBlur={(e) => {
              setTouched(true);
              props.onBlur?.(e);
            }}
            className={cn('flex-1', unit ? 'pr-12' : '', className)}
            error={shownError}
            aria-describedby={shownError || helperText ? descId : props['aria-describedby']}
            aria-invalid={shownError ? true : props['aria-invalid']}
          />
          {button}
        </div>
        {unit && (
          <div className="absolute inset-y-0 right-0 flex items-center pr-3">
            <span className="pointer-events-none text-[13px] text-zinc-400">{unit}</span>
          </div>
        )}

        {shownError ? (
          <p id={descId} className="mt-1.5 text-[13px] text-red-700 dark:text-red-400">
            {shownError}
          </p>
        ) : helperText ? (
          <p id={descId} className="mt-1.5 text-[13px] text-zinc-500 dark:text-zinc-400">
            {helperText}
          </p>
        ) : null}

        {suggestions && suggestions.length > 0 && (
          <div role="group" aria-label="Suggestions" className="mt-3">
            <div className="divide-y divide-zinc-200 border-y border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
              {suggestions.map((suggestion, index) => {
                const isSelected = inputValue === suggestion.value;
                return (
                  <button
                    key={index}
                    type="button"
                    aria-pressed={isSelected}
                    className={cn(
                      'group/sug relative flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors',
                      'before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:transition-colors',
                      isSelected
                        ? 'before:bg-zinc-900 dark:before:bg-zinc-100'
                        : 'hover:before:bg-zinc-300 dark:hover:before:bg-zinc-600',
                    )}
                    onClick={() => handleSuggestionClick(suggestion)}
                  >
                    <span className="block flex-1">
                      <span className="block break-words text-[14px] font-medium text-zinc-900 group-hover/sug:underline group-hover/sug:underline-offset-4 dark:text-zinc-100">
                        {suggestion.title}
                      </span>
                      <span className="block text-[12px] text-zinc-500 dark:text-zinc-400">
                        {suggestion.description}
                      </span>
                    </span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-zinc-900 dark:text-zinc-100" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
