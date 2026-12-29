import { useMemo } from "react";
import type { Session } from "next-auth";
import { initialsOf, colorForId, UNASSIGNED_COLOR } from "@/lib/assignee";
import type { Card } from "@/types/board";
import type { BoardMember } from "@/store/boardTypes";
import type { AssigneeOption } from "./types";

export function useAssigneeOptions(
  members: BoardMember[],
  session: Session | null,
  /** Keeps the assigned person in the list after they left the board. */
  assignedCard?: Pick<Card, "assigneeId" | "assigneeInitials" | "assigneeColor">
): AssigneeOption[] {
  const currentUser = session?.user;
  const currentUserEmail = currentUser?.email ?? null;
  const currentUserName = currentUser?.name ?? null;
  const currentUserId = (currentUser as { id?: string } | undefined)?.id ?? "";

  const currentMember = useMemo(() => {
    if (!currentUserEmail) return null;
    return (
      members.find(
        (m) => m.email?.toLowerCase() === currentUserEmail.toLowerCase()
      ) ?? null
    );
  }, [members, currentUserEmail]);

  const assignedId = assignedCard?.assigneeId;
  const assignedInitials = assignedCard?.assigneeInitials;
  const assignedColor = assignedCard?.assigneeColor;

  return useMemo(() => {
    const list: AssigneeOption[] = [
      {
        id: "unassigned",
        name: "Unassigned",
        initials: "",
        color: UNASSIGNED_COLOR,
        unassigned: true,
      },
    ];

    if (currentMember) {
      list.push({
        id: currentMember.id,
        name: `${currentMember.name} (you)`,
        email: currentMember.email,
        image: currentMember.image,
        initials: initialsOf(currentMember.name),
        color: colorForId(currentMember.id),
      });
    } else if (currentUserName || currentUserEmail) {
      list.push({
        id: currentUserId,
        name: currentUserName ? `${currentUserName} (you)` : "You",
        email: currentUserEmail ?? undefined,
        image: currentUser?.image ?? undefined,
        initials: initialsOf(currentUserName),
        color: colorForId(currentUserId),
      });
    }

    for (const m of members) {
      if (currentMember && m.id === currentMember.id) continue;
      list.push({
        id: m.id,
        name: m.name,
        email: m.email,
        image: m.image,
        initials: initialsOf(m.name),
        color: colorForId(m.id),
      });
    }

    if (assignedId && !list.some((option) => option.id === assignedId)) {
      list.push({
        id: assignedId,
        name: members.length > 0 ? "Former member" : "Loading...",
        initials: assignedInitials ?? "",
        color: assignedColor ?? UNASSIGNED_COLOR,
      });
    }

    return list;
  }, [
    members,
    currentMember,
    currentUser?.image,
    currentUserEmail,
    currentUserId,
    currentUserName,
    assignedId,
    assignedInitials,
    assignedColor,
  ]);
}
