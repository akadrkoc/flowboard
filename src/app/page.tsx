"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useBoardStore } from "@/store/boardStore";
import { GraphQLRequestError } from "@/lib/graphqlFetch";
import LoadingSpinner from "@/components/ui/LoadingSpinner";

export default function Home() {
  const router = useRouter();
  const loadBoards = useBoardStore((s) => s.loadBoards);
  const createBoard = useBoardStore((s) => s.createBoard);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    async function redirect() {
      try {
        const boards = await loadBoards();
        let boardId: string;

        if (boards.length > 0) {
          const lastId = localStorage.getItem("flowboard-last-board");
          boardId =
            boards.find((b) => b.id === lastId)?.id ?? boards[0].id;
        } else {
          const created = await createBoard("My Board");
          boardId = created.id;
        }

        router.replace(`/board/${boardId}`);
      } catch (err) {
        if (err instanceof GraphQLRequestError && err.code === "UNAUTHENTICATED") {
          router.replace("/login");
        } else {
          setFailed(true);
        }
      }
    }

    redirect();
  }, [loadBoards, createBoard, router]);

  if (failed) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e] px-4">
        <p className="text-lg text-red-400 mb-4">Could not load your boards</p>
        <button
          onClick={() => window.location.reload()}
          className="px-4 py-2 rounded-md bg-violet-600 hover:bg-violet-500 text-sm font-medium text-white transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-center h-screen bg-[#fbf6ef] dark:bg-[#16161e]">
      <LoadingSpinner label="Loading FlowBoard..." />
    </div>
  );
}
