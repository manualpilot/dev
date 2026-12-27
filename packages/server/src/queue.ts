/** Returns a function that runs a task once the ones before it are done, and returns what comes of it. */
export function createQueue() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>) => {
    const turn = last.then(task, task);
    last = turn;
    return turn;
  };
}
