"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import DeleteAccountSection from "@/components/settings/DeleteAccountSection";
import OwnedBoard, { type BoardSummary } from "@/components/settings/OwnedBoard";
import PasswordSection from "@/components/settings/PasswordSection";
import { sectionClass } from "@/components/settings/styles";
import LoadingSpinner from "@/components/ui/LoadingSpinner";
import { useSavedTheme } from "@/hooks/useSavedTheme";
import { graphqlFetch } from "@/lib/graphqlFetch";
import { errMessage } from "@/store/helpers";
import { GET_ACCOUNT_QUERY } from "@/store/queries";

interface AccountData {
  me: { id: string; name: string; email: string };
  boards: BoardSummary[];
}

export default function SettingsPage() {
  const [account, setAccount] = useState<AccountData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useSavedTheme();

  const load = useCallback(
    () =>
      graphqlFetch<AccountData>(GET_ACCOUNT_QUERY)
        .then((data) => {
          setAccount(data);
          setError(null);
        })
        .catch((err) => setError(errMessage(err, "Could not load your account"))),
    []
  );

  useEffect(() => {
    load();
  }, [load]);

  const owned = account?.boards.filter((b) => b.ownerId === account.me.id) ?? [];

  return (
    <main className="min-h-screen bg-[#fbf6ef] dark:bg-[#16161e] px-4 py-8">
      <div className="max-w-xl mx-auto space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to my boards
        </Link>
        <div>
          <h1 className="text-lg font-semibold text-foreground">Settings</h1>
          {account && (
            <p className="text-sm text-muted-foreground">
              {account.me.name} · {account.me.email}
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-500">
            {error}{" "}
            <button onClick={load} className="underline">
              Retry
            </button>
          </p>
        )}
        {!account && !error && <LoadingSpinner label="Loading settings..." />}

        {account && (
          <>
            <PasswordSection />
            <section className={sectionClass} aria-labelledby="boards-heading">
              <h2 id="boards-heading" className="text-sm font-semibold text-foreground">
                Boards you own
              </h2>
              {owned.length === 0 ? (
                <p className="text-sm text-muted-foreground">You do not own any boards.</p>
              ) : (
                <ul className="space-y-4">
                  {owned.map((board) => (
                    <OwnedBoard key={board.id} board={board} onChanged={load} />
                  ))}
                </ul>
              )}
            </section>
            <DeleteAccountSection ownsBoards={owned.length > 0} />
          </>
        )}
      </div>
    </main>
  );
}
