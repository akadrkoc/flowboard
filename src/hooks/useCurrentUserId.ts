"use client";

import { useSession } from "next-auth/react";

export function useCurrentUserId(): string | undefined {
  const { data: session } = useSession();
  return (session?.user as { id?: string } | undefined)?.id;
}
