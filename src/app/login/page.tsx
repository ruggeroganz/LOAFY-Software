"use client";

import { useActionState } from "react";
import { login } from "@/app/actions";
import { Notice } from "@/components/ui";

export default function LoginPage() {
  const [result, action, pending] = useActionState(login, null);
  return (
    <div className="mx-auto mt-24 max-w-sm">
      <h1 className="text-2xl font-semibold tracking-tight text-brand">LOAFY Ops</h1>
      <form action={action} className="card mt-6 p-5">
        <label className="label" htmlFor="password">
          Password
        </label>
        <input id="password" name="password" type="password" autoComplete="current-password" required autoFocus className="input" />
        <button className="btn btn-primary mt-4 w-full" disabled={pending}>
          Sign in
        </button>
        <Notice result={result} />
      </form>
    </div>
  );
}
