"use client";

import { useState } from "react";
import { signIn, signOut, useSession } from "next-auth/react";
import { goToLogin } from "@/lib/goToLogin";
import { graphqlFetch } from "@/lib/graphqlFetch";
import { errMessage } from "@/store/helpers";
import {
  CHANGE_PASSWORD_MUTATION,
  SIGN_OUT_EVERYWHERE_MUTATION,
} from "@/store/queries";
import {
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
  sectionClass,
} from "./styles";

export default function PasswordSection() {
  const { data: session } = useSession();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setChanged(false);
    setBusy(true);
    try {
      await graphqlFetch(CHANGE_PASSWORD_MUTATION, { currentPassword, newPassword });
      // The change ended every session, this one included. Start a new one here.
      const result = await signIn("credentials", {
        email: session?.user?.email,
        password: newPassword,
        redirect: false,
      });
      if (result?.error) {
        goToLogin();
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setChanged(true);
    } catch (err) {
      setError(errMessage(err, "Unable to change the password"));
    } finally {
      setBusy(false);
    }
  };

  const signOutEverywhere = async () => {
    if (!window.confirm("Sign out on all devices, including this one?")) return;
    setError(null);
    setBusy(true);
    try {
      await graphqlFetch(SIGN_OUT_EVERYWHERE_MUTATION);
      await signOut({ callbackUrl: "/login" });
    } catch (err) {
      setError(errMessage(err, "Unable to sign out everywhere"));
      setBusy(false);
    }
  };

  return (
    <section className={sectionClass} aria-labelledby="password-heading">
      <h2 id="password-heading" className="text-sm font-semibold text-foreground">
        Password and sessions
      </h2>
      <form onSubmit={changePassword} className="space-y-3">
        <div>
          <label htmlFor="current-password" className={labelClass}>
            Current password
          </label>
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="new-password" className={labelClass}>
            New password
          </label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={10}
            placeholder="At least 10 characters"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className={inputClass}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-500">
            {error}
          </p>
        )}
        {changed && (
          <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">
            Password changed. Your other devices were signed out.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy} className={primaryButtonClass}>
            Change password
          </button>
          <button
            type="button"
            onClick={signOutEverywhere}
            disabled={busy}
            className={secondaryButtonClass}
          >
            Sign out on all devices
          </button>
        </div>
      </form>
    </section>
  );
}
