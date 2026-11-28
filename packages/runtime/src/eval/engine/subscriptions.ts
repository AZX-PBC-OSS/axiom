/**
 * The session's listener registry, `[ENGINE-5.1.1]`–`[ENGINE-5.1.3]`.
 *
 * A listener is registered against one binding key — the `fieldId` alone, or the `fieldId`
 * with the row's wire-typed key — and released by the function `subscribe` returns. Release is
 * idempotent, and an empty set is dropped with its key so a form that mounts and unmounts
 * controls keeps no dead entry. The registry only delivers: it decides nothing about what
 * changed, so the pass and the registry cannot disagree.
 */
export class EngineSubscriptions {
  private readonly bindings = new Map<string, Set<() => void>>();
  private readonly form = new Set<() => void>();
  private readonly reportListenerError: ((error: unknown, bindingKey: string) => void) | undefined;

  /**
   * `reportListenerError` is the host's channel for a failing listener. Without one the
   * failure is not swallowed: the other listeners are still delivered to, and then the first
   * failure is thrown, because a form that silently stopped updating is worse than an
   * exception the host can see.
   */
  constructor(reportListenerError?: (error: unknown, bindingKey: string) => void) {
    this.reportListenerError = reportListenerError;
  }

  /** Registers `listener` for one binding key; the returned release is idempotent. */
  subscribe(bindingKey: string, listener: () => void): () => void {
    const registered = this.bindings.get(bindingKey) ?? new Set<() => void>();
    this.bindings.set(bindingKey, registered);
    registered.add(listener);
    return (): void => {
      const current = this.bindings.get(bindingKey);
      if (current === undefined) return;
      current.delete(listener);
      if (current.size === 0) this.bindings.delete(bindingKey);
    };
  }

  /** Registers a listener for the form channel; the returned release is idempotent. */
  subscribeForm(listener: () => void): () => void {
    this.form.add(listener);
    return (): void => {
      this.form.delete(listener);
    };
  }

  /** Whether any binding listener exists, so eviction need not index an unsubscribed form. */
  hasBindings(): boolean {
    return this.bindings.size > 0;
  }

  /** How many listeners one binding currently has, so a leak is counted rather than assumed. */
  count(bindingKey: string): number {
    return this.bindings.get(bindingKey)?.size ?? 0;
  }

  /**
   * Releases every listener of the keys a predicate selects, `[ENGINE-5.1.2]`.
   *
   * A subscription whose field became unreadable is evicted, not muted: its count becomes
   * zero, so a host that counts subscriptions sees the revocation rather than a silent gap.
   */
  evict(shouldEvict: (bindingKey: string) => boolean): readonly string[] {
    const evicted: string[] = [];
    for (const key of [...this.bindings.keys()]) {
      if (!shouldEvict(key)) continue;
      evicted.push(key);
      this.bindings.delete(key);
    }
    return evicted;
  }

  /**
   * Notifies the selected bindings and the form channel.
   *
   * Every listener is collected before any runs, because a listener may release itself, or a
   * sibling's subscription, while being notified. A listener that throws never stops the
   * remaining delivery, so one host bug cannot mute the rest of the form: with an error channel
   * every failure is reported to it, and without one the first failure is thrown after delivery,
   * because a commit that silently stopped updating a control is worse than a visible error.
   */
  notify(bindingKeys: readonly string[], formChanged: boolean): void {
    const pending: { readonly bindingKey: string; readonly listener: () => void }[] = [];
    for (const key of bindingKeys) {
      for (const listener of this.bindings.get(key) ?? [])
        pending.push({ bindingKey: key, listener });
    }
    if (formChanged) {
      for (const listener of this.form) pending.push({ bindingKey: '$form', listener });
    }
    let firstFailure: { readonly error: unknown } | undefined;
    for (const entry of pending) {
      try {
        entry.listener();
      } catch (error) {
        if (this.reportListenerError === undefined) firstFailure ??= { error };
        else this.reportListenerError(error, entry.bindingKey);
      }
    }
    if (firstFailure !== undefined) throw firstFailure.error;
  }
}
