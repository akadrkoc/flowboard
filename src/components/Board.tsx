"use client";

import { useState, useCallback, useRef } from "react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  pointerWithin,
  rectIntersection,
  KeyboardCode,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragStartEvent,
  type DragEndEvent,
  type DragOverEvent,
  type CollisionDetection,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useBoardStore } from "@/store/boardStore";
import { useFilteredColumns } from "@/hooks/useFilteredColumns";
import KanbanColumn from "./KanbanColumn";
import AddColumnHeader from "./AddColumnHeader";
import KanbanCard from "./KanbanCard";
import FilterEmptyBanner from "./views/FilterEmptyBanner";
import type { Card, Column } from "@/types/board";

export default function Board() {
  const columns = useBoardStore((s) => s.columns);
  const moveCard = useBoardStore((s) => s.moveCard);
  const returnCardLocal = useBoardStore((s) => s.returnCardLocal);
  const moveCardLocal = useBoardStore((s) => s.moveCardLocal);
  const { filteredColumns, hasActiveFilters, totalFilteredCards } =
    useFilteredColumns();
  const [activeCard, setActiveCard] = useState<Card | null>(null);
  /** The dragged card as it was before the drag, and its place in its column. */
  const dragOrigin = useRef<{ card: Card; index: number } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter opens a card, so only the space bar starts a drag.
      keyboardCodes: {
        start: [KeyboardCode.Space],
        cancel: [KeyboardCode.Esc],
        end: [KeyboardCode.Space, KeyboardCode.Enter],
      },
    })
  );

  const collisionDetection: CollisionDetection = useCallback((args) => {
    // Without a pointer the card is moved with the keyboard.
    if (!args.pointerCoordinates) return closestCenter(args);

    const collisions = pointerWithin(args);
    if (collisions.length === 0) return rectIntersection(args);

    const isCard = (id: UniqueIdentifier) =>
      args.droppableContainers.find((c) => c.id === id)?.data.current?.type === "card";
    if (collisions.some(({ id }) => isCard(id))) {
      return collisions.filter(({ id }) => isCard(id));
    }

    // Over a column but between two of its cards: use the nearest card. Below
    // the last one, the column itself is the target, which means its end.
    const { y } = args.pointerCoordinates;
    const column = collisions[0].data?.droppableContainer.data.current?.column as
      | Column
      | undefined;
    const cardIds = new Set<UniqueIdentifier>(column?.cards.map((c) => c.id));
    const cards = args.droppableContainers.filter(({ id }) => cardIds.has(id));
    const isAboveACard = cards.some(({ id }) => {
      const rect = args.droppableRects.get(id);
      return rect && y < rect.bottom;
    });
    return isAboveACard
      ? closestCenter({ ...args, droppableContainers: cards })
      : collisions;
  }, []);

  const findColumnByCardId = useCallback(
    (cardId: string) => {
      return columns.find((col) => col.cards.some((c) => c.id === cardId));
    },
    [columns]
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const { active } = event;
      const col = findColumnByCardId(active.id as string);
      const card = col?.cards.find((c) => c.id === active.id);
      if (!col || !card) return;
      setActiveCard(card);
      dragOrigin.current = { card, index: col.cards.indexOf(card) };
    },
    [findColumnByCardId]
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const { active, over } = event;
      if (!over) return;

      const activeId = active.id as string;
      const overId = over.id as string;

      const activeCol = findColumnByCardId(activeId);
      const overCol =
        columns.find((c) => c.id === overId) || findColumnByCardId(overId);

      if (!activeCol || !overCol || activeCol.id === overCol.id) return;

      const overCardIdx = overCol.cards.findIndex((c) => c.id === overId);
      const newIndex = overCardIdx >= 0 ? overCardIdx : overCol.cards.length;

      moveCardLocal(activeId, overCol.id, newIndex);
    },
    [columns, findColumnByCardId, moveCardLocal]
  );

  /** Takes back what handleDragOver has shown so far. */
  const returnToOrigin = useCallback(() => {
    const origin = dragOrigin.current;
    dragOrigin.current = null;
    setActiveCard(null);
    if (origin) returnCardLocal(origin.card, origin.index);
  }, [returnCardLocal]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      const origin = dragOrigin.current;

      // handleDragOver has already moved the card to the column under it. All
      // indexes count the full column, including cards hidden by a filter.
      const column = findColumnByCardId(active.id as string);
      const overIndex = column?.cards.findIndex((c) => c.id === over?.id) ?? -1;
      const isOverColumn = over?.id === column?.id;

      returnToOrigin();
      if (!origin || !column || (overIndex < 0 && !isOverColumn)) return;

      const isSameColumn = column.id === origin.card.columnId;
      const newIndex = isOverColumn ? column.cards.length - 1 : overIndex;
      if (isSameColumn && newIndex === origin.index) return;

      moveCard(origin.card.id, column.id, newIndex);
    },
    [findColumnByCardId, returnToOrigin, moveCard]
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={returnToOrigin}
    >
      <div className="flex-1 min-h-0 overflow-y-auto md:overflow-x-auto md:overflow-y-hidden">
        <FilterEmptyBanner
          show={hasActiveFilters && totalFilteredCards === 0}
        />
        <div
          className="flex flex-col md:flex-row md:items-start gap-3 md:gap-5 px-3 sm:px-4 md:px-6 py-3 sm:py-4 md:py-6 md:h-full md:min-w-max"
          style={{ justifyContent: "safe center" }}
        >
          {filteredColumns.map((column, index) => (
            <KanbanColumn
              key={column.id}
              column={column}
              index={index}
            />
          ))}
          <div className="flex-shrink-0">
            <AddColumnHeader />
          </div>
        </div>
      </div>

      <DragOverlay dropAnimation={{ duration: 150, easing: "ease" }}>
        {activeCard ? (
          <KanbanCard card={activeCard} isDraggingOverlay />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
