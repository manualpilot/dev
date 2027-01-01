import { useSyncExternalStore } from "react";

/** States by a key, which stay when what shows them is gone for a while. */
export class SharedStates<Key, State> {
  #states: ReadonlyMap<Key, State>;
  readonly #listeners = new Set<() => void>();

  constructor(states: Iterable<readonly [Key, State]> = []) {
    this.#states = new Map(states);
  }

  /** This is another map after every change. */
  getAll = () => this.#states;

  /** The key is the last one from then on. Without a state, this forgets it. */
  set(key: Key, state: State | undefined) {
    const states = new Map(this.#states);
    states.delete(key);
    if (state !== undefined) states.set(key, state);
    this.#states = states;
    for (const listener of this.#listeners) listener();
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
}

/** Reads the states, again on every change. */
export function useSharedStates<Key, State>(states: SharedStates<Key, State>) {
  return useSyncExternalStore(states.subscribe, states.getAll);
}
