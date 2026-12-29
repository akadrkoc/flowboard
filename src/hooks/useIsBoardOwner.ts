"use client";

import { useBoardStore } from "@/store/boardStore";
import { useCurrentUserId } from "@/hooks/useCurrentUserId";

export function useIsBoardOwner(): boolean {
  const boardOwnerId = useBoardStore((s) => s.boardOwnerId);
  const userId = useCurrentUserId();
  return Boolean(boardOwnerId && userId && boardOwnerId === userId);
}
