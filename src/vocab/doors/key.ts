/** Door keys are `<issue>/<goal>/<n>`, n counting attempts for that goal (SPEC §8). */
export function doorKey(issue: string, goal: string, n: number): string {
  return `${issue}/${goal}/${n}`;
}
