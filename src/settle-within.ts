/**
 * Runs the tasks together and waits for all of them, but at most `ms`. Never throws: a failed or
 * slow task is logged, and what it was doing is lost.
 */
export async function settleWithin(ms: number, tasks: (() => Promise<unknown>)[]): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms);
  });
  // An async wrapper, so a task that throws before returning a promise is caught too
  const all = Promise.allSettled(tasks.map(async (task) => task()));
  const results = await Promise.race([all, deadline]);
  clearTimeout(timer);
  if (results === 'late') {
    console.error(`flush took longer than ${ms}ms, continuing without it`);
    return;
  }
  for (const result of results) {
    if (result.status === 'rejected') console.error('flush failed', result.reason);
  }
}
