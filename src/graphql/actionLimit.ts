import { GraphQLError } from "graphql";
import { rateLimit, type RateLimitOptions } from "@/lib/rateLimit";

const HOUR_MS = 60 * 60_000;

/** Limits per user, on top of the general request limit of the API. */
const LIMITS = {
  // Shared by everything that asks for the password, so guesses add up.
  passwordCheck: { limit: 10, windowMs: 15 * 60_000 },
  signOutEverywhere: { limit: 10, windowMs: HOUR_MS },
  invite: { limit: 30, windowMs: HOUR_MS },
  answerInvitation: { limit: 60, windowMs: HOUR_MS },
  manageBoard: { limit: 60, windowMs: HOUR_MS },
} satisfies Record<string, RateLimitOptions>;

export type LimitedAction = keyof typeof LIMITS;

export const actionLimitKey = (action: LimitedAction, userId: string) =>
  `action:${action}:${userId}`;

/** Counts this call and throws once the user has reached the limit. */
export function limitAction(action: LimitedAction, userId: string): void {
  if (rateLimit(actionLimitKey(action, userId), LIMITS[action]).ok) return;
  throw new GraphQLError("Too many attempts. Please try again later.", {
    extensions: { code: "RATE_LIMITED" },
  });
}
