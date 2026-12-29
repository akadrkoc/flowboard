import { AuditLog } from "@/models/AuditLog";

export const AUDIT_ACTIONS = {
  MEMBER_INVITED: "member.invited",
  MEMBER_REMOVED: "member.removed",
  COLUMN_ADDED: "column.added",
  COLUMN_RENAMED: "column.renamed",
  COLUMN_DELETED: "column.deleted",
  SPRINT_CREATED: "sprint.created",
  SPRINT_COMPLETED: "sprint.completed",
  BOARD_RENAMED: "board.renamed",
  BOARD_DELETED: "board.deleted",
  BOARD_TRANSFERRED: "board.transferred",
  INVITATION_ACCEPTED: "invitation.accepted",
  INVITATION_DECLINED: "invitation.declined",
  INVITATION_CANCELLED: "invitation.cancelled",
  REGISTERED: "auth.registered",
  LOGIN: "auth.login",
  LOGIN_FAILED: "auth.login_failed",
  PASSWORD_CHECK_FAILED: "auth.password_check_failed",
  PASSWORD_CHANGED: "auth.password_changed",
  SESSIONS_REVOKED: "auth.sessions_revoked",
  ACCOUNT_DELETED: "account.deleted",
} as const;

interface LogSecurityEventParams {
  boardId?: string;
  actorId?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: string;
}

/**
 * Persist a security audit entry; failures are logged but never block the action.
 * Never pass passwords, tokens or what someone typed into a login form.
 */
export async function logSecurityEvent(
  params: LogSecurityEventParams
): Promise<void> {
  try {
    await AuditLog.create({
      boardId: params.boardId,
      actorId: params.actorId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      details: params.details?.slice(0, 500),
    });
  } catch (err) {
    console.error("[AuditLog] Failed to write security event:", err);
  }
}
