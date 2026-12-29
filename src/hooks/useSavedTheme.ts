"use client";

import { useEffect } from "react";
import { useBoardStore } from "@/store/boardStore";

/** Applies the theme the user chose earlier; dark is the default. */
export function useSavedTheme(): void {
  useEffect(() => {
    const isDark = localStorage.getItem("flowboard-dark") !== "false";
    document.documentElement.classList.toggle("dark", isDark);
    if (!isDark) useBoardStore.setState({ darkMode: false });
  }, []);
}
