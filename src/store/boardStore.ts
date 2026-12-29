import { create } from "zustand";
import type { Card } from "@/types/board";
import { graphqlFetch, hasPendingMutations } from "@/lib/graphqlFetch";
import { getSocket } from "@/lib/socket";
import type { StoreApi } from "zustand";
import type { BoardInvitation, BoardState } from "./boardTypes";
import {
  ADD_COLUMN_MUTATION,
  ADD_COMMENT_MUTATION,
  ADD_SUBTASK_MUTATION,
  CANCEL_INVITATION_MUTATION,
  COMPLETE_SPRINT_MUTATION,
  CREATE_BOARD_MUTATION,
  CREATE_CARD_MUTATION,
  CREATE_SPRINT_MUTATION,
  DELETE_CARD_MUTATION,
  DELETE_CARDS_MUTATION,
  DELETE_COLUMN_MUTATION,
  DELETE_SUBTASK_MUTATION,
  GET_ACTIVITY_FEED_QUERY,
  GET_BOARD_INVITATIONS_QUERY,
  GET_BOARD_MEMBERS_QUERY,
  GET_BOARD_QUERY,
  GET_BOARDS_LIST_QUERY,
  GET_COMMENTS_QUERY,
  GET_SUBTASKS_QUERY,
  GET_SPRINTS_QUERY,
  INVITE_MEMBER_MUTATION,
  MOVE_CARD_MUTATION,
  MOVE_CARDS_MUTATION,
  REMOVE_MEMBER_MUTATION,
  RENAME_COLUMN_MUTATION,
  RESTORE_CARDS_MUTATION,
  TOGGLE_SUBTASK_MUTATION,
  UPDATE_CARD_MUTATION,
} from "./queries";
import {
  applyCardMove,
  errMessage,
  mapApiColumns,
  mergeColumnOnDelete,
  settleTempItem,
} from "./helpers";
import { attachBoardSocketListeners, joinCurrentBoard } from "./socketListeners";
import { VIEW_STORAGE_KEY } from "@/types/views";
import type { BoardView } from "@/types/views";

export type { BoardState } from "./boardTypes";

const REFRESH_ATTEMPTS = 10;
const REFRESH_RETRY_MS = 500;
/** The server accepts at most this many cards in one bulk request. */
const MAX_BULK_CARDS = 100;

/** Sends a bulk mutation, in several requests if there are too many cards. */
async function sendBulk(
  query: string,
  cardIds: string[],
  variables: Record<string, unknown> = {}
): Promise<void> {
  // Cards that are still being created are unknown to the server.
  const saved = cardIds.filter((id) => !id.startsWith("temp-"));
  for (let i = 0; i < saved.length; i += MAX_BULK_CARDS) {
    const chunk = saved.slice(i, i + MAX_BULK_CARDS);
    await graphqlFetch(query, { cardIds: chunk, ...variables });
  }
}

/**
 * For changes that are shown before the server confirms them. After a rejection
 * the board is loaded again. Putting back the old state instead would discard
 * live events that arrived in the meantime.
 */
function undoRejectedChange(
  get: StoreApi<BoardState>["getState"],
  err: unknown,
  message: string
): void {
  console.error(`${message}:`, err);
  get().pushError(errMessage(err, message));
  get().refreshBoard();
}

/** Counts board loads, so that the answer to an outdated one can be ignored. */
let latestLoad = 0;

/** Everything that belongs to one board and must not carry over to the next. */
const EMPTY_BOARD = {
  boardOwnerId: null,
  columns: [],
  members: [],
  invitations: [],
  sprints: [],
  activeSprint: null,
  commentsByCard: {},
  activityFeedByCard: {},
  subtasksByCard: {},
  lastDeletedCards: [],
  searchQuery: "",
  filterPriority: null,
  filterLabel: null,
  filterAssignee: null,
} satisfies Partial<BoardState>;

export const useBoardStore = create<BoardState>((set, get) => ({
  boardId: null,
  boardOwnerId: null,
  boards: [],
  refreshCount: 0,
  revokedBoardId: null,
  columns: [],
  loading: false,
  darkMode: true,
  activeView: "kanban",
  searchQuery: "",
  filterPriority: null,
  filterLabel: null,
  filterAssignee: null,
  lastDeletedCards: [],
  commentsByCard: {},
  activityFeedByCard: {},
  subtasksByCard: {},
  members: [],
  invitations: [],
  activeSprint: null,
  sprints: [],
  errors: [],
  addCardRequest: null,
  selectMode: false,
  selectedCardIds: {},

  toggleSelectMode: () =>
    set((state) => ({
      selectMode: !state.selectMode,
      selectedCardIds: state.selectMode ? {} : state.selectedCardIds,
    })),
  setSelectMode: (on: boolean) =>
    set((state) => ({
      selectMode: on,
      selectedCardIds: on ? state.selectedCardIds : {},
    })),
  toggleCardSelection: (cardId: string) =>
    set((state) => {
      const next = { ...state.selectedCardIds };
      if (next[cardId]) {
        delete next[cardId];
      } else {
        next[cardId] = true;
      }
      return { selectedCardIds: next };
    }),
  clearSelection: () => set({ selectedCardIds: {} }),

  bulkDeleteSelected: () => {
    const ids = Object.keys(get().selectedCardIds);
    if (ids.length === 0) return;
    const deleted = get()
      .columns.flatMap((col) => col.cards)
      .filter((card) => ids.includes(card.id));
    set((state) => ({
      columns: state.columns.map((col) => ({
        ...col,
        cards: col.cards.filter((card) => !ids.includes(card.id)),
      })),
      lastDeletedCards: deleted,
      selectedCardIds: {},
      selectMode: false,
    }));

    sendBulk(DELETE_CARDS_MUTATION, ids).catch((err: unknown) => {
      set({ lastDeletedCards: [] });
      undoRejectedChange(get, err, "Failed to delete cards");
    });
  },

  bulkMoveSelected: (toColumnId: string) => {
    const { selectedCardIds, columns } = get();
    const ids = Object.keys(selectedCardIds);
    if (ids.length === 0) return;
    const targetCol = columns.find((c) => c.id === toColumnId);
    if (!targetCol) return;

    // Like the server: cards go to the end, those already there stay in place.
    let end = targetCol.cards.length;
    for (const id of ids) {
      if (targetCol.cards.some((card) => card.id === id)) continue;
      get().moveCardLocal(id, toColumnId, end++);
    }
    set({ selectedCardIds: {}, selectMode: false });

    sendBulk(MOVE_CARDS_MUTATION, ids, { toColumnId }).catch((err: unknown) => {
      undoRejectedChange(get, err, "Failed to move cards");
    });
  },

  requestAddCard: (columnId: string) =>
    set((state) => ({
      addCardRequest: {
        columnId,
        nonce: (state.addCardRequest?.nonce ?? 0) + 1,
      },
    })),
  clearAddCardRequest: () => set({ addCardRequest: null }),

  pushError: (message: string) => {
    const id = `err-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ errors: [...state.errors, { id, message }] }));
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        set((state) => ({ errors: state.errors.filter((e) => e.id !== id) }));
      }, 5000);
    }
  },

  dismissError: (id: string) =>
    set((state) => ({ errors: state.errors.filter((e) => e.id !== id) })),

  loadBoard: async (boardId: string) => {
    const load = ++latestLoad;
    set({ loading: true });
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_BOARD_QUERY, { id: boardId });
      if (load !== latestLoad) return;
      set({
        boardId,
        boardOwnerId: data.board.ownerId ?? null,
        columns: mapApiColumns(data.board.columns),
      });
    } finally {
      if (load === latestLoad) set({ loading: false });
    }
  },

  refreshBoard: async () => {
    const { boardId } = get();
    if (!boardId) return;

    get().loadMembers();
    get().loadSprints();
    set((state) => ({ refreshCount: state.refreshCount + 1 }));

    for (let attempt = 0; attempt < REFRESH_ATTEMPTS; attempt++) {
      const columnsBefore = get().columns;
      const wasIdle = !hasPendingMutations();
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const data: any = await graphqlFetch(GET_BOARD_QUERY, { id: boardId });
        if (get().boardId !== boardId) return;

        // If the board changed while the answer was on its way, by the user or
        // by a live event, the answer is already outdated. Ask again.
        if (wasIdle && get().columns === columnsBefore) {
          set({
            boardOwnerId: data.board.ownerId ?? null,
            columns: mapApiColumns(data.board.columns),
          });
          return;
        }
      } catch (error) {
        console.error("Failed to refresh board:", error);
      }
      await new Promise((resolve) => setTimeout(resolve, REFRESH_RETRY_MS));
      if (get().boardId !== boardId) return;
    }
  },

  initSocket: () => {
    const socket = getSocket();
    const detach = attachBoardSocketListeners(socket, get, set);
    return () => {
      detach();
      const { boardId } = get();
      if (boardId && socket.connected) socket.emit("leave-board", boardId);
    };
  },

  closeRevokedBoard: () =>
    set((state) => ({
      ...EMPTY_BOARD,
      revokedBoardId: state.boardId,
      boardId: null,
      selectMode: false,
      selectedCardIds: {},
    })),

  moveCardLocal: (cardId, toColumnId, newIndex) => {
    set((state) => {
      const columns = applyCardMove(
        state.columns,
        cardId,
        toColumnId,
        newIndex
      );
      return columns ? { columns } : state;
    });
  },

  returnCardLocal: (card, index) => {
    get().moveCardLocal(card.id, card.columnId, index);
    // Passing through another column may have changed the completion date.
    set((state) => ({
      columns: state.columns.map((col) => ({
        ...col,
        cards: col.cards.map((c) =>
          c.id === card.id ? { ...c, completedAt: card.completedAt } : c
        ),
      })),
    }));
  },

  moveCard: (cardId, toColumnId, newIndex) => {
    get().moveCardLocal(cardId, toColumnId, newIndex);

    const { boardId } = get();
    if (boardId) {
      graphqlFetch(MOVE_CARD_MUTATION, { cardId, toColumnId, newIndex }).catch(
        (err: unknown) => {
          undoRejectedChange(get, err, "Failed to move card");
        }
      );
    }
  },

  addCard: (columnId, cardData) => {
    const tempId = `temp-${Date.now()}`;

    set((state) => {
      const columns = state.columns.map((col) => {
        if (col.id !== columnId) return col;
        const newCard: Card = {
          ...cardData,
          id: tempId,
          columnId,
          order: col.cards.length,
        };
        return { ...col, cards: [...col.cards, newCard] };
      });
      return { columns };
    });

    graphqlFetch(CREATE_CARD_MUTATION, {
      columnId,
      input: {
        title: cardData.title,
        description: cardData.description || null,
        labels: cardData.labels,
        priority: cardData.priority,
        dueDate: cardData.dueDate || null,
        storyPoints: cardData.storyPoints,
        assigneeId: cardData.assigneeId ?? null,
      },
    })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then((data: any) => {
        const createdCard = data.createCard;
        set((state) => ({
          columns: state.columns.map((col) => ({
            ...col,
            cards: settleTempItem(col.cards, tempId, {
              id: createdCard.id,
              order: createdCard.order,
              completedAt: createdCard.completedAt || undefined,
            }),
          })),
        }));
      })
      .catch((err: unknown) => {
        console.error("Failed to create card:", err);
        get().pushError(errMessage(err, "Failed to create card"));
        set((state) => ({
          columns: state.columns.map((col) => ({
            ...col,
            cards: col.cards.filter((c) => c.id !== tempId),
          })),
        }));
      });
  },

  updateCard: (cardId, updates) => {
    set((state) => ({
      columns: state.columns.map((col) => ({
        ...col,
        cards: col.cards.map((card) =>
          card.id === cardId ? { ...card, ...updates } : card
        ),
      })),
    }));

    if (cardId.startsWith("temp-")) return Promise.resolve();

    const allowedKeys = [
      "title",
      "description",
      "labels",
      "priority",
      "dueDate",
      "storyPoints",
      "assigneeId",
    ] as const;
    const input: Record<string, unknown> = {};
    for (const key of allowedKeys) {
      const value = (updates as Record<string, unknown>)[key];
      if (value !== undefined) input[key] = value;
    }

    if (Object.keys(input).length === 0) return Promise.resolve();

    const mutation = graphqlFetch(UPDATE_CARD_MUTATION, { cardId, input }).catch(
      (err: unknown) => {
        undoRejectedChange(get, err, "Failed to update card");
        throw err;
      }
    );

    return mutation.then(() => undefined);
  },

  deleteCard: (cardId) => {
    let deletedCard: Card | undefined;
    const { columns } = get();
    for (const col of columns) {
      const card = col.cards.find((c) => c.id === cardId);
      if (card) {
        deletedCard = { ...card };
        break;
      }
    }

    set((state) => ({
      columns: state.columns.map((col) => ({
        ...col,
        cards: col.cards.filter((c) => c.id !== cardId),
      })),
      lastDeletedCards: deletedCard ? [deletedCard] : [],
    }));

    if (!cardId.startsWith("temp-")) {
      graphqlFetch(DELETE_CARD_MUTATION, { cardId }).catch((err: unknown) => {
        set({ lastDeletedCards: [] });
        undoRejectedChange(get, err, "Failed to delete card");
      });
    }
  },

  restoreCard: () => {
    const { lastDeletedCards: cards, columns } = get();
    if (cards.length === 0) return;

    set({
      columns: columns.map((col) => {
        const restored = cards.filter((card) => card.columnId === col.id);
        return {
          ...col,
          cards: [...col.cards, ...restored].map((card, order) => ({
            ...card,
            order,
          })),
        };
      }),
      lastDeletedCards: [],
    });
    // Cards of a column that is gone come back in another one.
    const isMissingColumn = cards.some(
      (card) => !columns.some((col) => col.id === card.columnId)
    );

    sendBulk(
      RESTORE_CARDS_MUTATION,
      cards.map((card) => card.id)
    )
      .then(() => {
        if (isMissingColumn) get().refreshBoard();
      })
      .catch((err: unknown) => {
        undoRejectedChange(get, err, "Failed to restore cards");
      });
  },

  dismissUndo: () => set({ lastDeletedCards: [] }),

  loadComments: async (cardId) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_COMMENTS_QUERY, { cardId });
      set((state) => ({
        commentsByCard: {
          ...state.commentsByCard,
          [cardId]: data.comments || [],
        },
      }));
    } catch (err) {
      console.error("Failed to load comments:", err);
      get().pushError(errMessage(err, "Failed to load comments"));
    }
  },

  addComment: (cardId, text) => {
    graphqlFetch(ADD_COMMENT_MUTATION, { cardId, text })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then((data: any) => {
        const comment = data.addComment;
        set((state) => {
          const existing = state.commentsByCard[cardId] ?? [];
          return {
            commentsByCard: {
              ...state.commentsByCard,
              [cardId]: existing.some((c) => c.id === comment.id)
                ? existing
                : [...existing, comment],
            },
          };
        });
        get().loadActivityFeed(cardId);
      })
      .catch((err: unknown) => {
        console.error("Failed to add comment:", err);
        get().pushError(errMessage(err, "Failed to add comment"));
      });
  },

  loadActivityFeed: async (cardId) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_ACTIVITY_FEED_QUERY, { cardId });
      set((state) => ({
        activityFeedByCard: {
          ...state.activityFeedByCard,
          [cardId]: data.activityFeed || [],
        },
      }));
    } catch (err) {
      console.error("Failed to load activity feed:", err);
      get().pushError(errMessage(err, "Failed to load activity"));
    }
  },

  loadSubtasks: async (cardId) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_SUBTASKS_QUERY, { cardId });
      set((state) => ({
        subtasksByCard: {
          ...state.subtasksByCard,
          [cardId]: data.subtasks || [],
        },
      }));
    } catch (err) {
      console.error("Failed to load subtasks:", err);
      get().pushError(errMessage(err, "Failed to load subtasks"));
    }
  },

  addSubtask: async (cardId, title) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(ADD_SUBTASK_MUTATION, {
        cardId,
        title,
      });
      const subtask = data.addSubtask;
      set((state) => ({
        subtasksByCard: {
          ...state.subtasksByCard,
          // A live event may have reloaded the list before this answer arrived.
          [cardId]: [
            ...(state.subtasksByCard[cardId] ?? []).filter((s) => s.id !== subtask.id),
            subtask,
          ],
        },
      }));
      get().loadActivityFeed(cardId);
    } catch (err) {
      console.error("Failed to add subtask:", err);
      get().pushError(errMessage(err, "Failed to add subtask"));
      throw err;
    }
  },

  toggleSubtask: async (subtaskId, cardId) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(TOGGLE_SUBTASK_MUTATION, { subtaskId });
      const updated = data.toggleSubtask;
      set((state) => ({
        subtasksByCard: {
          ...state.subtasksByCard,
          [cardId]: (state.subtasksByCard[cardId] ?? []).map((s) =>
            s.id === subtaskId ? { ...s, completed: updated.completed } : s
          ),
        },
      }));
      get().loadActivityFeed(cardId);
    } catch (err) {
      console.error("Failed to toggle subtask:", err);
      get().pushError(errMessage(err, "Failed to update subtask"));
    }
  },

  deleteSubtask: async (subtaskId, cardId) => {
    try {
      await graphqlFetch(DELETE_SUBTASK_MUTATION, { subtaskId });
      set((state) => ({
        subtasksByCard: {
          ...state.subtasksByCard,
          [cardId]: (state.subtasksByCard[cardId] ?? []).filter(
            (s) => s.id !== subtaskId
          ),
        },
      }));
    } catch (err) {
      console.error("Failed to delete subtask:", err);
      get().pushError(errMessage(err, "Failed to delete subtask"));
    }
  },

  setSearchQuery: (query) => set({ searchQuery: query }),
  setFilterPriority: (priority) => set({ filterPriority: priority }),
  setFilterLabel: (label) => set({ filterLabel: label }),
  setFilterAssignee: (assignee) => set({ filterAssignee: assignee }),
  clearFilters: () =>
    set({
      searchQuery: "",
      filterPriority: null,
      filterLabel: null,
      filterAssignee: null,
    }),

  loadMembers: async () => {
    const { boardId } = get();
    if (!boardId) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_BOARD_MEMBERS_QUERY, { boardId });
      set({ members: data.boardMembers || [] });
    } catch (err) {
      console.error("Failed to load members:", err);
      get().pushError(errMessage(err, "Failed to load members"));
    }
  },

  inviteMember: async (email) => {
    const { boardId } = get();
    if (!boardId) return;
    try {
      await graphqlFetch(INVITE_MEMBER_MUTATION, { boardId, email });
      get().loadInvitations();
    } catch (err) {
      console.error("Failed to invite member:", err);
      get().pushError(errMessage(err, "Failed to invite member"));
      throw err;
    }
  },

  loadInvitations: async () => {
    const { boardId } = get();
    if (!boardId) return;
    try {
      const data = await graphqlFetch<{ boardInvitations: BoardInvitation[] }>(
        GET_BOARD_INVITATIONS_QUERY,
        { boardId }
      );
      if (get().boardId === boardId) set({ invitations: data.boardInvitations });
    } catch (err) {
      console.error("Failed to load invitations:", err);
      get().pushError(errMessage(err, "Failed to load invitations"));
    }
  },

  cancelInvitation: async (invitationId) => {
    try {
      await graphqlFetch(CANCEL_INVITATION_MUTATION, { invitationId });
    } catch (err) {
      console.error("Failed to cancel invitation:", err);
      get().pushError(errMessage(err, "Failed to cancel invitation"));
    }
    // Also after a failure: it may have been answered in the meantime.
    await get().loadInvitations();
  },

  removeMember: async (userId) => {
    const { boardId } = get();
    if (!boardId) return false;
    set((state) => ({
      members: state.members.filter((m) => m.id !== userId),
    }));
    try {
      await graphqlFetch(REMOVE_MEMBER_MUTATION, { boardId, userId });
      return true;
    } catch (err) {
      undoRejectedChange(get, err, "Failed to remove member");
      return false;
    }
  },

  addColumn: (name) => {
    const { boardId } = get();
    if (!boardId) return;

    const tempId = `temp-col-${Date.now()}`;
    set((state) => ({
      columns: [...state.columns, { id: tempId, title: name, cards: [] }],
    }));

    graphqlFetch(ADD_COLUMN_MUTATION, { boardId, name })
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .then((data: any) => {
        const col = data.addColumn;
        set((state) => ({
          columns: settleTempItem(state.columns, tempId, { id: col.id }),
        }));
      })
      .catch((err: unknown) => {
        console.error("Failed to add column:", err);
        get().pushError(errMessage(err, "Failed to add column"));
        set((state) => ({
          columns: state.columns.filter((c) => c.id !== tempId),
        }));
      });
  },

  renameColumn: (columnId, name) => {
    set((state) => ({
      columns: state.columns.map((c) =>
        c.id === columnId ? { ...c, title: name } : c
      ),
    }));

    graphqlFetch(RENAME_COLUMN_MUTATION, { columnId, name }).catch(
      (err: unknown) => {
        undoRejectedChange(get, err, "Failed to rename column");
      }
    );
  },

  loadSprints: async () => {
    const { boardId } = get();
    if (!boardId) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_SPRINTS_QUERY, { boardId });
      set({
        sprints: data.sprints || [],
        activeSprint: data.activeSprint || null,
      });
    } catch (err) {
      console.error("Failed to load sprints:", err);
      get().pushError(errMessage(err, "Failed to load sprints"));
    }
  },

  createSprint: async (name, startDate, endDate) => {
    const { boardId } = get();
    if (!boardId) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(CREATE_SPRINT_MUTATION, {
        boardId,
        name,
        startDate,
        endDate,
      });
      const sprint = data.createSprint;
      set((state) => ({
        activeSprint: sprint,
        sprints: [
          sprint,
          ...state.sprints.map((s) => ({ ...s, isActive: false })),
        ],
      }));
    } catch (err) {
      console.error("Failed to create sprint:", err);
      get().pushError(errMessage(err, "Failed to create sprint"));
      throw err;
    }
  },

  completeSprint: async (sprintId) => {
    try {
      await graphqlFetch(COMPLETE_SPRINT_MUTATION, { sprintId });
      set((state) => ({
        activeSprint:
          state.activeSprint?.id === sprintId ? null : state.activeSprint,
        sprints: state.sprints.map((s) =>
          s.id === sprintId ? { ...s, isActive: false } : s
        ),
      }));
    } catch (err) {
      console.error("Failed to complete sprint:", err);
      get().pushError(errMessage(err, "Failed to complete sprint"));
    }
  },

  deleteColumn: (columnId) => {
    const { columns } = get();
    if (columns.length <= 1) return;

    set((state) => ({
      columns: mergeColumnOnDelete(state.columns, columnId),
    }));

    graphqlFetch(DELETE_COLUMN_MUTATION, { columnId }).catch(
      (err: unknown) => {
        undoRejectedChange(get, err, "Failed to delete column");
      }
    );
  },

  toggleDarkMode: () =>
    set((state) => {
      const newDarkMode = !state.darkMode;
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("dark", newDarkMode);
        localStorage.setItem("flowboard-dark", String(newDarkMode));
      }
      return { darkMode: newDarkMode };
    }),
  setActiveView: (view: BoardView) => {
    set({ activeView: view });
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(VIEW_STORAGE_KEY, view);
      } catch {
        // Ignore storage errors.
      }
    }
  },

  loadBoards: async () => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(GET_BOARDS_LIST_QUERY);
      const boards = (data.boards ?? []) as { id: string; name: string }[];
      set({ boards });
      return boards;
    } catch (err) {
      console.error("Failed to load boards:", err);
      get().pushError(errMessage(err, "Failed to load boards"));
      throw err;
    }
  },

  createBoard: async (name: string) => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const data: any = await graphqlFetch(CREATE_BOARD_MUTATION, { name });
      const board = data.createBoard as { id: string; name: string };
      set((state) => ({ boards: [...state.boards, board] }));
      return board;
    } catch (err) {
      console.error("Failed to create board:", err);
      get().pushError(errMessage(err, "Failed to create board"));
      throw err;
    }
  },

  switchBoard: async (newBoardId: string) => {
    const { boardId: oldBoardId } = get();
    if (oldBoardId === newBoardId) return;

    try {
      const socket = getSocket();
      if (oldBoardId && socket.connected) {
        socket.emit("leave-board", oldBoardId);
      }
    } catch {
      // Socket not initialized yet.
    }

    set({ ...EMPTY_BOARD, boardId: null, loading: true });

    await get().loadBoard(newBoardId);
    // Another board was opened before this one had loaded.
    if (get().boardId !== newBoardId) return;

    // Does nothing while still connecting; the "connect" listener joins then.
    joinCurrentBoard(getSocket(), get);

    get().loadMembers();
    get().loadSprints();

    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("flowboard-last-board", newBoardId);
      } catch {
        // Storage quota etc.
      }
    }
  },
}));
