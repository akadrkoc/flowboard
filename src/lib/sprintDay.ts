/**
 * A sprint starts and ends on a calendar day, which the server stores as midnight
 * UTC. Returns local midnight of the same day, so that it is not shown as the day
 * before in time zones west of UTC.
 */
export function sprintDay(isoDate: string): Date {
  const [year, month, day] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day);
}
