"use client";

import { useCallback, useEffect, useState } from "react";
import { Mail, X } from "lucide-react";
import { graphqlFetch } from "@/lib/graphqlFetch";
import { useBoardStore } from "@/store/boardStore";
import {
  ACCEPT_INVITATION_MUTATION,
  DECLINE_INVITATION_MUTATION,
  GET_MY_INVITATIONS_QUERY,
} from "@/store/queries";
import { errMessage } from "@/store/helpers";
import { useBoardNavigation } from "@/hooks/useBoardNavigation";
import { useClickOutside } from "@/hooks/useClickOutside";

interface ReceivedInvitation {
  id: string;
  boardName: string;
  invitedByName: string;
}

/** Invitations sent to the current user. Invisible while there are none. */
export default function InvitationsPanel() {
  const pushError = useBoardStore((s) => s.pushError);
  const { navigateToBoard } = useBoardNavigation();
  const [invitations, setInvitations] = useState<ReceivedInvitation[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelRef = useClickOutside(open, () => setOpen(false));

  const load = useCallback(
    () =>
      graphqlFetch<{ myInvitations: ReceivedInvitation[] }>(GET_MY_INVITATIONS_QUERY)
        .then((data) => setInvitations(data.myInvitations))
        .catch((err) => console.error("Failed to load invitations:", err)),
    []
  );

  // Nothing announces a new invitation, so look again when the user returns.
  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);

  const answer = async (send: () => Promise<void>) => {
    setBusy(true);
    try {
      await send();
      setOpen(false);
    } catch (err) {
      pushError(errMessage(err, "Failed to answer the invitation"));
    } finally {
      setBusy(false);
      load();
    }
  };

  const accept = (invitationId: string) =>
    answer(async () => {
      const data = await graphqlFetch<{ acceptInvitation: { id: string } }>(
        ACCEPT_INVITATION_MUTATION,
        { invitationId }
      );
      await navigateToBoard(data.acceptInvitation.id);
    });

  const decline = (invitationId: string) =>
    answer(async () => {
      await graphqlFetch(DECLINE_INVITATION_MUTATION, { invitationId });
    });

  if (invitations.length === 0) return null;

  return (
    <div className="relative" ref={panelRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label={`Invitations (${invitations.length})`}
        aria-expanded={open}
        className="relative p-2 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
      >
        <Mail className="w-4 h-4" />
        <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-violet-600 text-[9px] font-bold text-white flex items-center justify-center">
          {invitations.length}
        </span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-lg border border-border bg-popover shadow-xl z-[100] p-3">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[13px] font-semibold text-gray-800 dark:text-gray-100">
              Invitations
            </h3>
            <button onClick={() => setOpen(false)} aria-label="Close invitations">
              <X className="w-4 h-4 text-gray-400" />
            </button>
          </div>
          <div className="space-y-3 max-h-64 overflow-y-auto">
            {invitations.map((invitation) => (
              <div key={invitation.id}>
                <p className="text-[12px] text-gray-700 dark:text-gray-300 mb-1.5 break-words">
                  <strong>{invitation.invitedByName}</strong> invited you to{" "}
                  <strong>{invitation.boardName}</strong>
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => accept(invitation.id)}
                    disabled={busy}
                    className="px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-[11px] font-medium text-white transition-colors"
                  >
                    Accept
                  </button>
                  <button
                    onClick={() => decline(invitation.id)}
                    disabled={busy}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50 transition-colors"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
