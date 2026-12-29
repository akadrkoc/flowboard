import type { Card, Column } from "@/types/board";
import type { BoardView } from "@/types/views";

export interface BoardComment {
  id: string;
  text: string;
  cardId: string;
  authorName: string;
  authorImage?: string;
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  type: string;
  text: string;
  actorName: string;
  actorImage?: string;
  createdAt: string;
}

export interface Subtask {
  id: string;
  cardId: string;
  title: string;
  completed: boolean;
  order: number;
}

export interface BoardMember {
  id: string;
  name: string;
  email: string;
  image?: string;
}

export interface BoardInvitation {
  id: string;
  email: string;
  expiresAt: string;
}

export interface SprintInfo {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
}

export interface BoardState {
  boardId: string | null;
  boardOwnerId: string | null;
  boards: { id: string; name: string }[];
  loadBoards: () => Promise<{ id: string; name: string }[]>;
  createBoard: (name: string) => Promise<{ id: string; name: string }>;
  switchBoard: (boardId: string) => Promise<void>;
  columns: Column[];
  loading: boolean;
  darkMode: boolean;
  activeView: BoardView;
  searchQuery: string;
  filterPriority: string | null;
  filterLabel: string | null;
  filterAssignee: string | null;
  /** The cards of the last delete, which "Undo" brings back. */
  lastDeletedCards: Card[];
  /** Rejects when the board cannot be loaded. */
  loadBoard: (boardId: string) => Promise<void>;
  /** Reloads the open board in the background, without a loading state. */
  refreshBoard: () => Promise<void>;
  /** Goes up with every refresh, so open panels can reload their own data. */
  refreshCount: number;
  /** Starts listening to live events. Returns a function that stops it. */
  initSocket: () => () => void;
  /** Clears a board the user was removed from. */
  closeRevokedBoard: () => void;
  /** Set when the open board was closed that way, until the page has left it. */
  revokedBoardId: string | null;
  moveCardLocal: (cardId: string, toColumnId: string, newIndex: number) => void;
  /** Undoes moveCardLocal: puts a card back as it was before a drag. */
  returnCardLocal: (card: Card, index: number) => void;
  moveCard: (cardId: string, toColumnId: string, newIndex: number) => void;
  addCard: (
    columnId: string,
    card: Omit<Card, "id" | "order" | "columnId">
  ) => void;
  updateCard: (cardId: string, updates: Partial<Card>) => Promise<void>;
  deleteCard: (cardId: string) => void;
  toggleDarkMode: () => void;
  setActiveView: (view: BoardView) => void;
  setSearchQuery: (query: string) => void;
  setFilterPriority: (priority: string | null) => void;
  setFilterLabel: (label: string | null) => void;
  setFilterAssignee: (assignee: string | null) => void;
  clearFilters: () => void;
  restoreCard: () => void;
  dismissUndo: () => void;
  addColumn: (name: string) => void;
  renameColumn: (columnId: string, name: string) => void;
  deleteColumn: (columnId: string) => void;
  commentsByCard: Record<string, BoardComment[]>;
  activityFeedByCard: Record<string, ActivityItem[]>;
  subtasksByCard: Record<string, Subtask[]>;
  loadComments: (cardId: string) => Promise<void>;
  loadActivityFeed: (cardId: string) => Promise<void>;
  loadSubtasks: (cardId: string) => Promise<void>;
  addComment: (cardId: string, text: string) => void;
  addSubtask: (cardId: string, title: string) => Promise<void>;
  toggleSubtask: (subtaskId: string, cardId: string) => Promise<void>;
  deleteSubtask: (subtaskId: string, cardId: string) => Promise<void>;
  members: BoardMember[];
  loadMembers: () => Promise<void>;
  inviteMember: (email: string) => Promise<void>;
  /** Open invitations of the board; only its owner can load them. */
  invitations: BoardInvitation[];
  loadInvitations: () => Promise<void>;
  cancelInvitation: (invitationId: string) => Promise<void>;
  /** Resolves to whether the server accepted it. */
  removeMember: (userId: string) => Promise<boolean>;
  activeSprint: SprintInfo | null;
  sprints: SprintInfo[];
  loadSprints: () => Promise<void>;
  createSprint: (name: string, startDate: string, endDate: string) => Promise<void>;
  completeSprint: (sprintId: string) => Promise<void>;
  errors: { id: string; message: string }[];
  pushError: (message: string) => void;
  dismissError: (id: string) => void;
  addCardRequest: { columnId: string; nonce: number } | null;
  requestAddCard: (columnId: string) => void;
  clearAddCardRequest: () => void;
  selectMode: boolean;
  selectedCardIds: Record<string, true>;
  toggleSelectMode: () => void;
  setSelectMode: (on: boolean) => void;
  toggleCardSelection: (cardId: string) => void;
  clearSelection: () => void;
  bulkDeleteSelected: () => void;
  bulkMoveSelected: (toColumnId: string) => void;
}
