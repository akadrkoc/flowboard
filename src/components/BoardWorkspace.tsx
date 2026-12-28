"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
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
  const columns = useBoardStore((s) => s.columns);
  const activeView = useBoardStore((s) => s.activeView);
  const pushError = useBoardStore((s) => s.pushError);
  const accessRevoked = useBoardStore((s) => s.revokedBoardId === boardId);

  const [initializing, setInitializing] = useState(
    () => useBoardStore.getState().boardId !== boardId
  );
  const [error, setError] = useState<string | null>(null);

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

        try {
          localStorage.setItem("flowboard-last-board", boardId);
        } catch {
          // Ignore storage errors.
        }
      } catch (err) {
        if (cancelled) return;
        console.error("Board load error:", err);
        const message = (err as Error).message || "Failed to load board";
        setError(message);
        pushError(message);
      } finally {
        if (!cancelled) setInitializing(false);
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [boardId, switchBoard, pushError]);

  if (initializing) {
    return (
      <div className="flex items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e]">
        <LoadingSpinner label="Loading board..." />
      </div>
    );
  }

  if (error && columns.length === 0 && !loading) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e] px-4">
        <p className="text-lg text-red-400 mb-4">Error: {error}</p>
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
