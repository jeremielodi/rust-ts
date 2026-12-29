/** @noStd @entry */
function boot(): void {
  // The board startup code must initialize RAM and the stack before calling _start.
  // SAFETY: The aligned local word is live and accessed exclusively through the pointer.
  unsafe(() => {
    let storage: FixedArray<u32, 1> = [0];
    const ptr = mutPtrOf(storage);
    const reg = new Volatile<u32>(ptr);
    reg.write(42);
    reg.write(reg.read());
  });
}

/** @panicHandler */
function onPanic(): void {
  // Returning enters the generated spin loop.
}

/** @interrupt */
function TimerIRQ(): void {
  // The board supplies the vector table or trap dispatcher.
}
