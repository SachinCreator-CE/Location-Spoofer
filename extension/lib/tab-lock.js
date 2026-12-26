/**
 * Runs async work on one tab in order. A task for a tab starts only after the
 * tab's previous task has settled, so attaching, sending commands and detaching
 * never interleave on the same tab. Tasks for different tabs run independently.
 */
export class TabLock {
  #tails = new Map(); // tabId -> promise that settles when the tab's last task does

  /** Queue `task` for `tabId`. Resolves or rejects with the task's own result. */
  run(tabId, task) {
    const previous = this.#tails.get(tabId) || Promise.resolve();
    const result = previous.then(task);
    const tail = result.catch(() => {}); // one failed task must not block the next
    this.#tails.set(tabId, tail);
    tail.then(() => {
      if (this.#tails.get(tabId) === tail) this.#tails.delete(tabId);
    });
    return result;
  }

  /** Number of tabs that still have work queued. */
  get size() {
    return this.#tails.size;
  }
}
