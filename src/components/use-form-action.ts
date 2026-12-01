"use client";

import { startTransition, useActionState, type FormEvent } from "react";

type Result = { ok: boolean; message: string } | null;

/**
 * Like useActionState, but submits by hand so the browser does not clear the
 * form afterwards. A form that comes back with an error keeps what was typed.
 */
export function useFormAction(action: (previous: Result, form: FormData) => Promise<Result>) {
  const [result, dispatch, pending] = useActionState(action, null);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Passing the clicked button keeps its name and value in the submitted data.
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => dispatch(data));
  };
  return [result, onSubmit, pending] as const;
}
