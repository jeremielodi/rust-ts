// SAFETY: Both elements stay live and initialized, the write is exclusive, and all u32 bits are valid f32 bits.
unsafe(() => {
  let values: int[] = [10, 20];
  const p: MutPtr<int> = mutPtrOf(values);
  p.offset(1).write(42);
  const q: Ptr<int> = ptrOf(values);
  console.log(q.read(), q.offset(1).read());
  console.log(nullPtr<int>().isNull(), nullMutPtr<int>().isNull());
  const bits: u32 = 1065353216;
  console.log(transmute<u32, f32>(bits));
});
