"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { GraphQLRequestError } from "@/lib/graphqlFetch";
import { useBoardStore } from "@/store/boardStore";
import { isBoardView, VIEW_STORAGE_KEY } from "@/types/views";
import AppShell from "@/components/shell/AppShell";
import Board from "@/components/Board";
import ListView from "@/components/views/ListView";
import CalendarView from "@/components/views/CalendarView";
import FilterBar from "@/components/FilterBar";
import StatsBar from "@/components/StatsBar";
import AnalyticsDashboard from "@/components/analytics/AnalyticsDashboard";
import LoadingSpinner from "@/components/ui/LoadingSpinner";

/** Answers that mean the board does not exist or belongs to others. */
const UNAVAILABLE_CODES = ["FORBIDDEN", "NOT_FOUND", "BAD_USER_INPUT"];

interface BoardWorkspaceProps {
  boardId: string;
}

export default function BoardWorkspace({ boardId }: BoardWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const taskId = searchParams.get("task") ?? undefined;
  const switchBoard = useBoardStore((s) => s.switchBoard);
  const initSocket = useBoardStore((s) => s.initSocket);
  const setActiveView = useBoardStore((s) => s.setActiveView);
  const loading = useBoardStore((s) => s.loading);
  const activeView = useBoardStore((s) => s.activeView);
  const accessRevoked = useBoardStore((s) => s.revokedBoardId === boardId);

  const [initializing, setInitializing] = useState(
    () => useBoardStore.getState().boardId !== boardId
  );
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("flowboard-dark");
    const isDark = saved !== null ? saved === "true" : true;
    document.documentElement.classList.toggle("dark", isDark);
    if (!isDark) useBoardStore.setState({ darkMode: false });

    const savedView = localStorage.getItem(VIEW_STORAGE_KEY);
    if (savedView && isBoardView(savedView)) {
      setActiveView(savedView);
    }
  }, [setActiveView]);

  useEffect(() => initSocket(), [initSocket]);

  useEffect(() => {
    if (!accessRevoked) return;
    // Forget it before leaving: the user may be invited again later.
    useBoardStore.setState({ revokedBoardId: null });
    router.replace("/");
  }, [accessRevoked, router]);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setError(null);
      const currentId = useBoardStore.getState().boardId;
      if (currentId === boardId) {
        setInitializing(false);
        return;
      }

      setInitializing(true);
      try {
        await switchBoard(boardId);
      } catch (err) {
        if (cancelled) return;
        console.error("Board load error:", err);
        setError(err instanceof Error ? err : new Error("Failed to load board"));
      } finally {
        if (!cancelled) setInitializing(false);
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [boardId, switchBoard]);

  if (initializing) {
    return (
      <div className="flex items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e]">
        <LoadingSpinner label="Loading board..." />
      </div>
    );
  }

  if (
    error instanceof GraphQLRequestError &&
    UNAVAILABLE_CODES.includes(error.code ?? "")
  ) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e] px-4 text-center">
        <h1 className="text-lg font-semibold text-foreground mb-2">
          Board not available
        </h1>
        <p className="text-sm text-muted-foreground mb-4">
          It does not exist, or you do not have access to it.
        </p>
        <Link
          href="/"
          className="px-4 py-2 rounded-md bg-violet-600 hover:bg-violet-500 text-sm font-medium text-white transition-colors"
        >
          Go to my boards
        </Link>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e] px-4">
        <p className="text-lg text-red-400 mb-4">Error: {error.message}</p>
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-md bg-violet-600 hover:bg-violet-500 text-sm font-medium text-white transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  const showFilterBar =
    activeView === "kanban" ||
    activeView === "list" ||
    activeView === "calendar";

  const showStatsBar = activeView === "kanban";

  function renderView() {
    if (loading) {
      return (
        <div className="flex-1 flex items-center justify-center">
          <LoadingSpinner label="Loading board..." />
        </div>
      );
    }

    switch (activeView) {
      case "list":
        return <ListView />;
      case "calendar":
        return <CalendarView />;
      case "analytics":
        return <AnalyticsDashboard />;
      default:
        return <Board />;
    }
  }

  return (
    <AppShell boardId={boardId} taskId={taskId}>
      {showFilterBar && <FilterBar />}
      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {renderView()}
      </div>
      {showStatsBar && !loading && <StatsBar />}
    </AppShell>
  );
}
