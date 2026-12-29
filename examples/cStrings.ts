/** @extern("C") */
declare function strlen(text: Ptr<i8>): usize;

const greeting = new CString("café");
// SAFETY: greeting owns a live NUL-terminated UTF-8 buffer throughout both reads.
unsafe(() => {
  const text = greeting.asPtr();
  console.log(strlen(text), CStr.read(text));
});
