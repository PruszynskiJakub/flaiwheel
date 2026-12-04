/** Door keys are `<subject>/<goal>/<n>`, n counting attempts for that goal (SPEC §8). */
export function doorKey(subject: string, goal: string, n: number): string {
  return `${subject}/${goal}/${n}`;
}
