"use client";
import { startTransition, type FormEvent } from "react";

/**
 * onSubmit handler for forms driven by useActionState. React resets a form after its
 * action runs, which would wipe what the client typed when we answer with a validation
 * error (and uncheck controlled radios). Dispatching the action ourselves skips that reset.
 * The form keeps `action={action}` so it still works before JavaScript loads.
 */
export function submitKeepingValues(action: (fd: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(fd));
  };
}
