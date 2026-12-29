"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { graphqlFetch } from "@/lib/graphqlFetch";
import { errMessage } from "@/store/helpers";
import { DELETE_ACCOUNT_MUTATION } from "@/store/queries";
import { dangerButtonClass, inputClass, labelClass, sectionClass } from "./styles";

export default function DeleteAccountSection({ ownsBoards }: { ownsBoards: boolean }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const deleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.confirm("Delete your account? This cannot be undone.")) return;
    setError(null);
    setBusy(true);
    try {
      await graphqlFetch(DELETE_ACCOUNT_MUTATION, { password });
      await signOut({ callbackUrl: "/login" });
    } catch (err) {
      setError(errMessage(err, "Unable to delete the account"));
      setBusy(false);
    }
  };

  return (
    <section className={sectionClass} aria-labelledby="delete-heading">
      <h2 id="delete-heading" className="text-sm font-semibold text-red-500">
        Delete account
      </h2>
      <p className="text-sm text-muted-foreground">
        You leave all boards, and your comments stay under the name &quot;Deleted
        user&quot;.
      </p>
      {ownsBoards ? (
        <p className="text-sm text-foreground">
          First transfer or delete the boards you own.
        </p>
      ) : (
        <form onSubmit={deleteAccount} className="space-y-3">
          <div>
            <label htmlFor="delete-password" className={labelClass}>
              Confirm with your password
            </label>
            <input
              id="delete-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className={dangerButtonClass}>
            Delete my account
          </button>
        </form>
      )}
    </section>
  );
}
