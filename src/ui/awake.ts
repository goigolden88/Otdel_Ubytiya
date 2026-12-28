// Экран не гаснет, пока на него смотрят и не касаются (Wake Lock). Есть не везде: нет или
// отказали — телефон гаснет как обычно, игре от этого ничего.

interface Lock { release(): Promise<void> }

export function screenLock(): (awake: boolean) => void {
  let wanted = false, asking = false, lock: Lock | null = null;

  async function keep(): Promise<void> {
    const { wakeLock } = navigator as unknown as { wakeLock?: { request(kind: 'screen'): Promise<Lock & EventTarget> } };
    if (!wakeLock) return;
    asking = true;
    try {
      const got = await wakeLock.request('screen');
      lock = got;
      // Страницу скрыли — замок снимает сам браузер.
      got.addEventListener('release', () => { if (lock === got) lock = null; });
    } catch { /* батарея на исходе или запрещено */ }
    asking = false;
    if (!wanted) free();                    // пока спрашивали, уже расхотели
  }

  function free(): void {
    const held = lock;
    lock = null;
    held?.release().catch(() => {});
  }

  return (awake) => {
    wanted = awake;
    if (!awake) free();
    else if (!lock && !asking) void keep();
  };
}
