"use client";

import { useState } from "react";
import { graphqlFetch } from "@/lib/graphqlFetch";
import { errMessage } from "@/store/helpers";
import {
  DELETE_BOARD_MUTATION,
  GET_BOARD_MEMBERS_QUERY,
  RENAME_BOARD_MUTATION,
  TRANSFER_BOARD_MUTATION,
} from "@/store/queries";
import type { BoardMember } from "@/store/boardTypes";
import { dangerButtonClass, inputClass, secondaryButtonClass } from "./styles";

export interface BoardSummary {
  id: string;
  name: string;
  ownerId: string;
}

interface OwnedBoardProps {
  board: BoardSummary;
  /** Called after every change, so the list can be loaded again. */
  onChanged: () => Promise<void>;
}

export default function OwnedBoard({ board, onChanged }: OwnedBoardProps) {
  const [name, setName] = useState(board.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Possible new owners; null until "Transfer" was pressed. */
  const [candidates, setCandidates] = useState<BoardMember[] | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errMessage(err, "Something went wrong. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const change = (query: string, variables: Record<string, unknown> = {}) =>
    run(async () => {
      await graphqlFetch(query, { boardId: board.id, ...variables });
      await onChanged();
    });

  const showCandidates = () =>
    run(async () => {
      const data = await graphqlFetch<{ boardMembers: BoardMember[] }>(
        GET_BOARD_MEMBERS_QUERY,
        { boardId: board.id }
      );
      setCandidates(data.boardMembers.filter((m) => m.id !== board.ownerId));
    });

  const transfer = (member: BoardMember) => {
    const question = `Make ${member.name} the owner of "${board.name}"? You stay a member, but only they can change this back.`;
    if (window.confirm(question)) change(TRANSFER_BOARD_MUTATION, { userId: member.id });
  };

  const remove = () => {
    const question = `Delete "${board.name}" with all its cards for every member? This cannot be undone.`;
    if (window.confirm(question)) change(DELETE_BOARD_MUTATION);
  };

  return (
    <li className="space-y-2">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          change(RENAME_BOARD_MUTATION, { name });
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={`Name of ${board.name}`}
          maxLength={100}
          className={`${inputClass} flex-1 min-w-40`}
        />
        <button
          type="submit"
          disabled={busy || !name.trim() || name.trim() === board.name}
          className={secondaryButtonClass}
        >
          Rename
        </button>
        <button
          type="button"
          onClick={showCandidates}
          disabled={busy}
          aria-label={`Transfer ${board.name}`}
          className={secondaryButtonClass}
        >
          Transfer
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          aria-label={`Delete ${board.name}`}
          className={dangerButtonClass}
        >
          Delete
        </button>
      </form>

      {candidates && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {candidates.length === 0
            ? "There is no other member. Invite someone to this board first."
            : "New owner:"}
          {candidates.map((member) => (
            <button
              key={member.id}
              type="button"
              onClick={() => transfer(member)}
              disabled={busy}
              title={member.email}
              className="px-2.5 py-1 rounded-full bg-violet-500/15 text-violet-600 dark:text-violet-300 font-medium hover:bg-violet-500/25 transition-colors"
            >
              {member.name}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
    </li>
  );
}
