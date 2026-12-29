"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Trash2, Calendar, Flag, Hash } from "lucide-react";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import SubtaskList from "@/components/task/SubtaskList";
import ActivityFeed from "@/components/task/ActivityFeed";
import { useSession } from "next-auth/react";
import { useBoardStore } from "@/store/boardStore";
import type { Card as CardType } from "@/types/board";
import { UNASSIGNED_COLOR, isUnassigned } from "@/lib/assignee";
import { useBoardNavigation } from "@/hooks/useBoardNavigation";
import { useAvailableLabels } from "@/components/pickers/useAvailableLabels";
import { useAssigneeOptions } from "@/components/pickers/useAssigneeOptions";
import { LabelPickerDropdown } from "@/components/pickers/LabelPickerDropdown";
import { PriorityPicker } from "@/components/pickers/PriorityPicker";
import { StoryPointsPicker } from "@/components/pickers/StoryPointsPicker";
import { AssigneePickerDropdown } from "@/components/pickers/AssigneePickerDropdown";
import { StatusPickerDropdown } from "@/components/pickers/StatusPickerDropdown";

interface TaskDetailPanelProps {
  taskId: string;
  boardId: string;
}

export default function TaskDetailPanel({
  taskId,
  boardId,
}: TaskDetailPanelProps) {
  const router = useRouter();
  const { closeTask } = useBoardNavigation();
  const columns = useBoardStore((s) => s.columns);
  const updateCard = useBoardStore((s) => s.updateCard);
  const deleteCard = useBoardStore((s) => s.deleteCard);
  const moveCard = useBoardStore((s) => s.moveCard);
  const rawActivity = useBoardStore((s) => s.activityFeedByCard[taskId]);
  const activityItems = useMemo(() => rawActivity ?? [], [rawActivity]);
  const rawSubtasks = useBoardStore((s) => s.subtasksByCard[taskId]);
  const subtasks = useMemo(() => rawSubtasks ?? [], [rawSubtasks]);
  const loadActivityFeed = useBoardStore((s) => s.loadActivityFeed);
  const loadSubtasks = useBoardStore((s) => s.loadSubtasks);
  const refreshCount = useBoardStore((s) => s.refreshCount);
  const members = useBoardStore((s) => s.members);
  const loadMembers = useBoardStore((s) => s.loadMembers);
  const { data: session } = useSession();

  const card = useMemo(() => {
    for (const col of columns) {
      const found = col.cards.find((c) => c.id === taskId);
      if (found) return found;
    }
    return null;
  }, [columns, taskId]);

  const currentColumn = useMemo(
    () => columns.find((col) => col.cards.some((c) => c.id === taskId)),
    [columns, taskId]
  );

  // Text being typed, or null while it is unchanged. All other fields are saved
  // right away and shown straight from the card, so changes by others appear too.
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [newLabelDraft, setNewLabelDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [feedLoadedFor, setFeedLoadedFor] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle"
  );

  useEffect(() => {
    if (columns.length === 0) return;
    if (!card) {
      router.replace(`/board/${boardId}`);
    }
  }, [columns.length, card, boardId, router]);

  useEffect(() => {
    if (members.length === 0) loadMembers();
  }, [members.length, loadMembers]);

  const canLoadFeed = !!taskId && !taskId.startsWith("temp-");
  const feedLoading = canLoadFeed && feedLoadedFor !== taskId;

  useEffect(() => {
    if (!canLoadFeed) return;
    let ignore = false;
    Promise.all([loadActivityFeed(taskId), loadSubtasks(taskId)]).finally(() => {
      if (!ignore) setFeedLoadedFor(taskId);
    });
    return () => {
      ignore = true;
    };
    // refreshCount: load again after the board was refreshed.
  }, [canLoadFeed, taskId, loadActivityFeed, loadSubtasks, refreshCount]);

  const availableLabels = useAvailableLabels(columns, card?.labels ?? []);
  const assigneeOptions = useAssigneeOptions(members, session, card ?? undefined);

  if (!card) return null;

  const { labels } = card;
  const assigneeId =
    card.assigneeId ?? (isUnassigned(card.assigneeInitials) ? "unassigned" : "");

  /** Saves only the given fields, so that edits by others are not overwritten. */
  const save = async (changes: Partial<CardType>): Promise<boolean> => {
    setSaveState("saving");
    try {
      await updateCard(card.id, changes);
      setSaveState("saved");
      window.setTimeout(() => setSaveState("idle"), 2000);
      return true;
    } catch {
      // The store reports the error and restores the card.
      setSaveState("idle");
      return false;
    }
  };

  const saveTitle = async () => {
    const title = titleDraft?.trim();
    setTitleDraft(null);
    if (!title || title === card.title) return;
    // Keep the text after a failure, unless the user is typing again.
    if (!(await save({ title }))) setTitleDraft((draft) => draft ?? title);
  };

  const saveDescription = async () => {
    const description = descriptionDraft?.trim();
    setDescriptionDraft(null);
    if (description === undefined || description === (card.description ?? "")) return;
    if (!(await save({ description }))) {
      setDescriptionDraft((draft) => draft ?? description);
    }
  };

  const handleDelete = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    deleteCard(card.id);
    closeTask();
  };

  const handleStatusChange = (columnId: string) => {
    if (columnId === currentColumn?.id) return;
    const targetCol = columns.find((c) => c.id === columnId);
    if (!targetCol) return;
    moveCard(card.id, columnId, targetCol.cards.length);
    setTimeout(() => loadActivityFeed(card.id), 400);
  };

  const fieldClass =
    "w-full rounded-lg border border-[#ead7c3] dark:border-white/[0.08] bg-white dark:bg-[#252530] px-3 py-2.5 text-sm text-foreground outline-none focus:ring-1 focus:ring-violet-500/40 transition-colors";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeTask();
      }}
    >
      <DialogContent
        animated={false}
        showCloseButton
        className="sm:max-w-2xl lg:max-w-3xl max-h-[90vh] p-0 gap-0 overflow-hidden flex flex-col bg-[#fbf6ef] dark:bg-[#1a1a24] border-[#ead7c3] dark:border-white/[0.08] ring-[#ead7c3]/50 antialiased"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#ead7c3] dark:border-white/[0.08] flex-shrink-0">
          <div className="flex items-center gap-2 pr-8">
            <span className="text-sm font-medium text-muted-foreground">
              Task details
            </span>
            {saveState === "saving" && (
              <span className="text-xs text-muted-foreground">Saving...</span>
            )}
            {saveState === "saved" && (
              <span className="text-xs text-emerald-600 dark:text-emerald-400">
                Saved
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0">
          <div className="px-6 py-6 space-y-7">
          <input
            value={titleDraft ?? card.title}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={saveTitle}
            onKeyDown={(e) => e.key === "Enter" && saveTitle()}
            className="w-full text-xl font-semibold text-foreground bg-transparent outline-none placeholder:text-muted-foreground"
            placeholder="Task title"
          />

          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground">
                Status
              </label>
              <StatusPickerDropdown
                columns={columns}
                value={currentColumn?.id ?? ""}
                onChange={handleStatusChange}
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Flag className="w-3.5 h-3.5" />
                  Priority
                </label>
                <div className="flex items-center h-[42px] px-1">
                  <PriorityPicker
                    value={card.priority}
                    onChange={(priority) => save({ priority })}
                    size="sm"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Hash className="w-3.5 h-3.5" />
                  Story points
                </label>
                <div className="flex items-center h-[42px] px-1">
                  <StoryPointsPicker
                    value={card.storyPoints}
                    onChange={(storyPoints) => save({ storyPoints })}
                    size="sm"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Calendar className="w-3.5 h-3.5" />
                Due date
              </label>
              <input
                type="date"
                value={card.dueDate}
                onChange={(e) => save({ dueDate: e.target.value })}
                className={`${fieldClass} [color-scheme:dark]`}
                aria-label="Due date"
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-muted-foreground">
                Assignee
              </label>
              <AssigneePickerDropdown
                options={assigneeOptions}
                assigneeId={assigneeId}
                onAssigneeIdChange={(id) => {
                  if (id === assigneeId) return;
                  if (id === "unassigned") {
                    save({
                      assigneeId: null,
                      assigneeInitials: "",
                      assigneeColor: UNASSIGNED_COLOR,
                    });
                  } else {
                    const opt = assigneeOptions.find((o) => o.id === id);
                    save({
                      assigneeId: id,
                      ...(opt && !opt.unassigned
                        ? {
                            assigneeInitials: opt.initials,
                            assigneeColor: opt.color,
                          }
                        : {}),
                    });
                  }
                  setTimeout(() => loadActivityFeed(card.id), 400);
                }}
                label=""
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">
              Description
            </label>
            <textarea
              value={descriptionDraft ?? card.description ?? ""}
              onChange={(e) => setDescriptionDraft(e.target.value)}
              onBlur={saveDescription}
              rows={4}
              placeholder="Add a description..."
              className={`${fieldClass} resize-none`}
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">
              Labels
            </label>
            <LabelPickerDropdown
              labels={availableLabels}
              selectedLabels={labels}
              onToggle={(label) => {
                save({
                  labels: labels.includes(label)
                    ? labels.filter((l) => l !== label)
                    : [...labels, label],
                });
              }}
              newLabelDraft={newLabelDraft}
              onNewLabelDraftChange={setNewLabelDraft}
              onAddCustomLabel={(name) => {
                if (!labels.includes(name)) save({ labels: [...labels, name] });
                setNewLabelDraft("");
              }}
            />
          </div>

          <SubtaskList cardId={card.id} subtasks={subtasks} />

          <ActivityFeed
            cardId={card.id}
            items={activityItems}
            loading={feedLoading}
          />
          </div>
        </div>

        <div className="flex items-center justify-end px-6 py-4 border-t border-[#ead7c3] dark:border-white/[0.08] flex-shrink-0">
          <button
            onClick={handleDelete}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              confirmDelete
                ? "bg-red-600 hover:bg-red-500 text-white"
                : "text-red-500 hover:bg-red-500/10"
            }`}
          >
            <Trash2 className="w-4 h-4" />
            {confirmDelete ? "Confirm delete" : "Delete task"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
